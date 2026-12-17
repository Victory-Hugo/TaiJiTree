// Transparent colours: every colour input of the settings (all layer parameter panels, branch / appearance / collapse /
// legend groups, node window, pie palettes) offers "None" in the colour popover, except interface colours; the choice is
// kept by the layer or setting (the input still shows it after the panel is rebuilt), written to the R code as
// "#RRGGBB00", kept by a project, and drawn as nothing. Dropping a tree file on a workspace with a tree asks first.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, addLayer } from "./gui.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-transparent-"));
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));

const visibleColors = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('#settings input[type="color"]')]
      .filter((e) => e.offsetParent !== null && !e.closest("[hidden]") && !e.disabled)
      .map((e) => ({ sel: e.id ? `#${e.id}` : `#settings input[data-cat="${e.dataset.cat}"]`, opaque: e.dataset.opaque != null }))
  );
const alphaOf = (sel) => page.evaluate((s) => document.querySelector(s)?.dataset.alpha ?? null, sel);

// Opens the popover on `sel`, presses "None" and closes it; returns whether the popover offered the option.
async function makeTransparent(sel) {
  await page.locator(sel).first().scrollIntoViewIfNeeded();
  await page.locator(sel).first().click();
  await page.waitForSelector(".color-pop:not([hidden])");
  const offered = await page.isVisible(".color-pop .cp-clear");
  if (offered) {
    assert.equal(await page.textContent(".color-pop .cp-clear"), "透明");
    // An input shared by layers of one type already shows the colour set through another layer.
    if ((await alphaOf(sel)) !== "00") await page.click(".color-pop .cp-clear");
    assert.equal(await page.getAttribute(".color-pop .cp-clear", "aria-pressed"), "true");
  }
  await page.keyboard.press("Escape");
  await frames();
  return offered;
}

// Layers are selected through the app: node text layers are listed outside the layer list.
async function selectLayer(page, id) {
  await page.evaluate((x) => window.taijitree.selectLayer(x), id);
  await page.waitForFunction((x) => window.taijitree.activeLayer === x, id);
  await page.locator("#layerSections section:not([hidden]) details").evaluateAll((es) => es.forEach((e) => (e.open = true)));
}

let tested = 0;
const done = new Set();
// Each visible input of a scope is made transparent; `reopen` rebuilds the scope, after which the inputs must still show
// the transparent colour they got from the layer or setting.
async function checkScope(scope, reopen) {
  const changed = [];
  for (const { sel, opaque } of await visibleColors()) {
    const key = `${scope}/${sel}`;
    if (done.has(key)) continue;
    done.add(key);
    if (!(await page.isVisible(sel))) continue;
    const offered = await makeTransparent(sel);
    assert.equal(offered, !opaque, `${key}: transparent option`);
    if (!offered) continue;
    assert.equal(await alphaOf(sel), "00", `${key}: input shows transparent`);
    changed.push(sel);
    tested++;
  }
  await reopen();
  await frames();
  for (const sel of changed) if (await page.isVisible(sel)) assert.equal(await alphaOf(sel), "00", `${scope}/${sel}: kept after rebuilding`);
}

await openGroups(page, "layers");
const layers = await page.evaluate(() => window.taijitree.layers.map((l) => ({ id: l.id, type: l.type })));
const other = (id) => layers.find((l) => l.id !== id).id;
for (const l of layers) {
  await selectLayer(page, l.id);
  await frames();
  await checkScope(l.type, async () => {
    await selectLayer(page, other(l.id));
    await selectLayer(page, l.id);
  });
}
const added = ["node_points", "node_labels", "root_point", "root_edge", "branch_lengths", "annotation_text", "scale_grid", "scale_bar", "tip_point_lines", "extra_tile", "extra_heatmap", "extra_relative_bar", "extra_line", "extra_boxplot", "extra_violin", "extra_ridge", "highlight"];
for (const type of added) {
  const id = type === "highlight" ? await page.evaluate(() => window.taijitree.addHighlight(window.taijitree.tree.n + 2)?.id ?? window.taijitree.activeLayer) : await addLayer(page, type);
  if (type === "highlight") await selectLayer(page, id);
  await frames();
  await checkScope(type, async () => {
    await selectLayer(page, other(id));
    await selectLayer(page, id);
  });
}
await page.evaluate(() => window.taijitree.selectLayer(null));
for (const g of ["branches", "figure", "collapse", "legend"]) {
  if (!(await page.locator(`#gh-${g}`).count())) continue;
  await openGroups(page, g);
  await frames();
  await checkScope(`group:${g}`, () => page.evaluate(() => window.taijitree.setLegend({})));
}
// Palette editor: a category colour can be made transparent; gradient stops stay opaque.
await openGroups(page, "branches");
await page.selectOption("#branchPalette", "__edit");
await page.waitForSelector(".pal-edit:not([hidden])");
const stops = await page.locator(".pal-edit .pe-row").evaluateAll((rows) => rows.map((r) => [r.querySelector(".pe-name").textContent, r.querySelector(".pe-sw").dataset.opaque != null]));
assert.ok(stops.filter(([, o]) => o).length >= 2, JSON.stringify(stops));
assert.deepEqual(stops.filter(([, o]) => !o).map(([n]) => n), ["缺失值 / 未匹配"], "only gradient stops stay opaque");
await page.locator(".pal-edit .pe-close").dispatchEvent("click");
await page.evaluate(() => window.taijitree.setColorBy("branch", { ...window.taijitree.branchSpec, field: "group", palette: null }));
await frames();
await page.selectOption("#branchPalette", "__edit");
await page.waitForSelector(".pal-edit:not([hidden])");
const firstRow = page.locator(".pal-edit .pe-list .pe-row").first();
const level = await firstRow.locator(".pe-name").textContent();
await firstRow.locator(".pe-sw").dispatchEvent("click");
await page.waitForSelector(".color-pop:not([hidden])");
await page.click(".color-pop .cp-clear");
await frames();
assert.match(await firstRow.locator(".pe-hex").inputValue(), /^#[0-9A-F]{6}00$/);
await page.locator(".pal-edit .pe-close").dispatchEvent("click");
await page.keyboard.press("Escape");
await page.waitForFunction((l) => /^#[0-9A-F]{6}00$/.test(window.taijitree.branchSpec.palette?.[l] ?? ""), level);
tested++;

// Node window: colour of a clade and of its tip labels; fill and border of a collapsed clade.
const clade = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  let v = t.n;
  while (v < t.N && !(t.tipCount[v] >= 3 && t.tipCount[v] < t.n / 2)) v++;
  return v;
});
await openProps(page);
await page.evaluate((v) => window.taijitree.select(v), clade);
await page.waitForSelector("#props:not([hidden])");
for (const sel of ["#propsCladeColor", "#propsTipColor"]) {
  assert.ok(await makeTransparent(sel), sel);
  tested++;
}
await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade);
await page.evaluate((v) => (window.taijitree.select(-1), window.taijitree.select(v)), clade);
await frames();
await page.selectOption("#propsWedgeMode", "fixed");
for (const sel of ["#propsWedgeFill", "#propsWedgeBorder"]) {
  assert.ok(await makeTransparent(sel), sel);
  tested++;
}
const node = await page.evaluate((v) => {
  const a = window.taijitree;
  return { clade: a.cladeColorOf(v), tip: a.tipLabelColorOf(v), fill: a.wedgeStyles.get(v)?.fill, border: a.wedgeStyles.get(v)?.border ?? a.wedgeStyle.border };
}, clade);
assert.match(node.clade, /^#[0-9A-F]{6}00$/i, JSON.stringify(node));
assert.match(node.tip, /^#[0-9A-F]{6}00$/i, JSON.stringify(node));
assert.match(node.fill, /^#[0-9A-F]{6}00$/i);
// The border input shows the default border, already made transparent in the collapse group.
assert.match(node.border, /^#[0-9A-F]{6}00$/i);
await page.evaluate((v) => (window.taijitree.toggleCollapse(v), window.taijitree.select(-1)), clade);

assert.ok(tested >= 40, `tested ${tested}`);

// Interface colours stay opaque; the background keeps its own transparency switch.
assert.equal(await page.getAttribute("#accentCustom", "data-opaque"), "");
assert.equal(await page.getAttribute("#themeBg", "data-opaque"), "");

// The settings hold "#RRGGBB00": branch colour, pie palette and tip points of the demo.
const state = await page.evaluate(() => {
  const a = window.taijitree;
  const pie = a.layers.find((l) => l.type === "node_pie").params.palette;
  return { branchNa: a.branchSpec?.naColor ?? null, pie: Object.values(pie ?? {}), legendTitle: a.legend.titleStyle?.color ?? null, wedge: a.wedgeStyle };
});
assert.match(state.branchNa, /^#[0-9A-F]{6}00$/, "missing-value colour of the branch mapping");
assert.match(state.wedge.fill, /^#[0-9A-F]{6}00$/);
assert.match(state.wedge.border, /^#[0-9A-F]{6}00$/);
assert.ok(state.pie.length && state.pie.every((c) => /^#[0-9A-F]{6}00$/.test(c)), JSON.stringify(state.pie));
assert.match(state.legendTitle, /^#[0-9A-F]{6}00$/);

// R code: the colours are written with their alpha.
await page.click("#codeToggle");
await frames();
const code = await page.textContent("#codeText");
assert.match(code, /color = "#[0-9A-F]{6}00"/, "R code keeps transparent colours");
await page.click("#codeToggle");

// Drawing: a transparent branch colour draws no branch (only the tree layer is shown, on a white background).
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of [...a.layers]) if (l.type !== "tree") a.removeLayer(l.id);
  a.setTheme({ bgcolor: "#FFFFFF" });
});
const inked = async () => {
  await frames();
  const png = await page.locator("#stage canvas").first().screenshot();
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 600) n++;
    return n;
  }, png.toString("base64"));
};
await page.evaluate(() => window.taijitree.setBranchStatic([20, 40, 60, 255]));
const opaqueInk = await inked();
await page.evaluate(() => window.taijitree.setBranchStatic([20, 40, 60, 0]));
const clearInk = await inked();
assert.ok(opaqueInk > 500 && clearInk < opaqueInk * 0.05, `branch ink ${opaqueInk} -> ${clearInk}`);

// Project: the transparent branch colour comes back.
if (await page.isHidden("#exportList")) await page.click("#exportMenu");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const projectPath = join(dir, "clear.taijitree.gz");
await dl.saveAs(projectPath);
if (!(await page.isHidden("#exportList"))) await page.click("#exportMenu");
await page.evaluate(() => window.taijitree.setBranchStatic([20, 40, 60, 255]));
await page.setInputFiles("#projectFile", projectPath);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.branchColor?.static?.[3] === 0);
await openGroups(page, "branches");
assert.equal(await alphaOf("#branchColor"), "00");

// Dropping a tree file on a workspace with a tree asks whether to save it first; cancelling keeps the tree.
const drop = (name) =>
  page.evaluate((n) => {
    const dt = new DataTransfer();
    dt.items.add(new File(["((a:1,b:1):1,c:2);"], n, { type: "text/plain" }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, name);
const before = await page.evaluate(() => window.taijitree.tree.n);
await drop("dropped.nwk");
await page.waitForSelector("#projectDlg:not([hidden])");
assert.match(await page.textContent("#projectDlgText"), /树/);
await page.click("#projectDlgCancel");
await frames();
assert.equal(await page.evaluate(() => window.taijitree.tree.n), before, "cancel keeps the tree");
await drop("dropped.nwk");
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.source.name === "dropped.nwk" && window.taijitree.tree.n === 3);

// Map panel: land, borders, ocean and the point layer; the figure canvas background.
await page.click("#figAddMenu");
await page.click("#figAddMap");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1]?.app.layers.length === 1);
await frames();
for (const sel of ["#mapLand", "#mapLandBorder", "#mapOcean", "#mapColor", "#mapBorder"]) {
  if (!(await page.isVisible(sel))) await page.locator(sel).evaluate((e) => e.closest("details")?.setAttribute("open", ""));
  assert.ok(await makeTransparent(sel), sel);
  tested++;
}
const map = await page.evaluate(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  return { style: m.style, sym: m.layers[0].style ?? m.layers[0] };
});
for (const k of ["land", "landBorder", "ocean"]) assert.match(map.style[k], /^#[0-9a-f]{6}00$/, k);
assert.match(JSON.stringify(map.sym), /"color":"#[0-9A-F]{6}00"/);
await page.click("#canvasMenu");
await page.click("#canvasToggle");
await page.waitForSelector(".fig-page");
await page.click("#canvasMenu");
await page.click("#canvasSettings");
await page.waitForSelector('#canvasPanel[data-open="true"]');
assert.ok(await makeTransparent("#canvasBg"));
tested++;
assert.match(await page.evaluate(() => window.taijitreeGui.figure.canvas.background), /^#FFFFFF00$/);

assert.deepEqual(errors, []);
await browser.close();
console.log(`透明色 e2e 通过：${tested} 个颜色输入可设为透明并在重建后保持；R 代码、项目、绘制与拖入新树的确认框均正确`);
