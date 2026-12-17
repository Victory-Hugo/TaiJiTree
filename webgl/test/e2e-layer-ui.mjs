// Consistency of layer panel interaction: after fast consecutive operations (without waiting for frames) the parameter area, drawn data and R code must agree with the layer parameters.
// - Selecting a layer and switching the language change neither the config nor the R code and do not rebuild geometry;
// - After fast clicks on the heatmap column checkboxes, selected columns = layer parameters = number of tile columns = columns in the R code;
// - GPU data after a parameter change that uses the cache (geometry and colouring separated) equal, value by value, the full rebuild after clearing the cache (several layouts).
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generateR } from "../src/rcode.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
const code = () => page.evaluate(() => document.getElementById("codeText").textContent);
const config = () => page.evaluate(() => JSON.stringify(window.taijitree.exportConfig()));
const idOf = (type) => page.evaluate((type) => window.taijitree.layers.find((l) => l.type === type).id, type);
const row = (id) => `#layerList li[data-id="${id}"]`;

// Every outer layer's GPU data, compared as plain arrays.
const snapshot = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const out = {};
    for (const l of a.layers.filter((l) => l.type.startsWith("extra_"))) {
      const b = a.built.get(l.id);
      out[l.id] = b?.error ? { error: b.error.code } : { pos: Array.from(b.fill?.pos ?? []), rgba: Array.from(b.fill?.rgba ?? []), cells: Array.from(b.fill?.cells ?? []), over: (b.over ?? []).map((d) => [Array.from(d.verts), d.color]), points: Array.from(b.group?.pos ?? []), pointRgba: Array.from(b.group?.rgba ?? []), legends: JSON.stringify(b.legends), texts: JSON.stringify(b.texts ?? []), track: b.track };
    }
    return out;
  });
const fresh = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    a.extraCache = new Map();
    a.refreshLayers();
    a.renderNow(true);
  });

await frames();
const heat = await idOf("extra_heatmap");
const counts = {};
await page.evaluate(() => window.taijitree.addLayer("extra_tile", { data: "tip_metadata", treeBy: "node", dataBy: "node", value: "host", palette: "Set2" }));
await frames();
await page.evaluate(() => {
  const a = window.taijitree;
  const c = (window.__count = { refresh: 0 });
  const f = a.refreshLayers;
  a.refreshLayers = function (...args) {
    c.refresh++;
    return f.apply(this, args);
  };
});

// 1. Pure UI: selecting layers and switching the language leave the configuration, the R code and the geometry alone.
const code0 = await code();
const cfg0 = await config();
for (const type of ["extra_heatmap", "extra_absolute_bar", "extra_tile", "extra_point", "extra_heatmap"]) await page.click(`${row(await idOf(type))} .layer-name`);
await page.click('#lang button[data-lang="en"]');
await page.click('#lang button[data-lang="zh-CN"]');
await frames();
assert.equal(await code(), code0, "selection / language changed the R code");
assert.equal(await config(), cfg0, "selection / language changed the configuration");
assert.equal(await page.evaluate(() => window.__count.refresh), 0, "selection / language rebuilt layer geometry");
assert.equal(await page.evaluate(() => document.querySelectorAll('#layerList li[aria-current="true"]').length), 1);
assert.equal(await page.evaluate((id) => document.querySelector('#layerList li[aria-current="true"]').dataset.id, heat), heat);

// 2. Rapid switching between layers: the parameter section shows the selected layer's own values at once.
for (const type of ["extra_tile", "extra_absolute_bar", "extra_point", "extra_heatmap", "extra_tile"]) {
  const id = await idOf(type);
  await page.evaluate((id) => document.querySelector(`#layerList li[data-id="${id}"] .layer-name`).click(), id);
  const shown = await page.evaluate((type) => {
    const a = window.taijitree;
    const key = { extra_heatmap: "extraHeatmap", extra_tile: "extraTile", extra_absolute_bar: "extraAbsoluteBar", extra_point: "extraPoint" }[type];
    const sections = [...document.querySelectorAll("#layerSections > section")].filter((s) => !s.hidden).map((s) => s.id);
    const layer = a.layers.find((l) => l.id === a.activeLayer);
    return { sections, key, palette: document.getElementById(`${key}-palette`).value, expected: layer.params.palette ?? "" };
  }, type);
  assert.deepEqual(shown.sections, [`grp-${shown.key}`], `${type}: wrong parameter section`);
  assert.equal(shown.palette, shown.expected, `${type}: palette control shows another layer's value`);
}

// 3. Rapid clicks in the column picker (no frame in between): final picked set = layer params = cells = R code.
await page.click(`${row(heat)} .layer-name`);
await page.locator("#grp-extraHeatmap details.param-group").evaluateAll((es) => es.forEach((e) => (e.open = true)));
await page.click("#extraHeatmap-columns");
const clicks = await page.evaluate(() => {
  // Numeric columns only: mixing numeric and categorical columns in one heatmap is an error by design.
  const a = window.taijitree;
  const boxes = [...document.querySelectorAll('#extraHeatmap-columns-pop [role="option"]')].filter((b) => a.metaOf("tip_metadata").columns.get(b.dataset.value)?.kind === "num");
  const seq = [0, 1, 2, 3, 2, 4, 1, 5, 3, 1, 0, 6].map((i) => i % boxes.length);
  // Expected order: the order of the clicks (picking appends, unpicking removes).
  let order = [...a.layers.find((l) => l.id === a.activeLayer).params.columns];
  for (const i of seq) {
    const v = boxes[i].dataset.value;
    order = order.includes(v) ? order.filter((x) => x !== v) : [...order, v];
    boxes[i].click();
  }
  return order;
});
await frames();
const after = await page.evaluate((id) => {
  const a = window.taijitree;
  const l = a.layers.find((l) => l.id === id);
  const b = a.built.get(id);
  return { columns: l.params.columns, cells: b.fill.cells.length, tips: a.tree.n, checked: [...document.querySelectorAll('#extraHeatmap-columns-pop [aria-selected="true"]')].map((c) => c.dataset.value) };
}, heat);
assert.deepEqual([...after.checked].sort(), [...clicks].sort());
assert.deepEqual(after.columns, clicks, "layer columns differ from the checked boxes");
assert.equal(after.cells, after.tips * clicks.length, "heatmap cells do not match the selected columns");
const r = await code();
const rCols = /add_extra_heatmap\(([^\n]*)\)/.exec(r)?.[1].match(/columns = (c\([^)]*\)|"[^"]*")/)?.[1];
assert.equal(rCols, clicks.length === 1 ? `"${clicks[0]}"` : `c(${clicks.map((c) => `"${c}"`).join(", ")})`, "R code columns differ");

// 4. Cached updates equal a full rebuild, after colour, border, track and layout changes, on several layouts.
const edits = [
  ["extraHeatmap", 'change(document.getElementById("extraHeatmap-palette"), "magma")'],
  ["extraHeatmap", 'change(document.getElementById("extraHeatmap-naColor"), "#cccccc")'],
  ["extraHeatmap", 'document.getElementById("extraHeatmap-borderColor-on").click()'],
  ["extraHeatmap", 'change(document.getElementById("extraHeatmap-alpha"), "0.6")'],
  ["extraHeatmap", 'change(document.getElementById("extraHeatmap-width"), "0.3")'],
  ["extraTile", 'change(document.getElementById("extraTile-palette"), "Dark2")'],
  ["extraTile", 'change(document.getElementById("extraTile-track"), "5")'],
  ["extraAbsoluteBar", 'change(document.getElementById("extraAbsoluteBar-position"), "dodge")'],
  ["extraAbsoluteBar", 'change(document.getElementById("extraAbsoluteBar-palette"), "Paired")'],
  ["extraPoint", 'change(document.getElementById("extraPoint-alpha"), "0.5")'],
  ["extraPoint", 'change(document.getElementById("extraPoint-palette"), "Dark2")'],
];
const typeOf = { extraHeatmap: "extra_heatmap", extraTile: "extra_tile", extraAbsoluteBar: "extra_absolute_bar", extraPoint: "extra_point" };
let checked = 0;
for (const layout of ["circular", "rectangular", "fan", "dendrogram", "slanted"]) {
  await page.evaluate((layout) => window.taijitree.setLayout(layout), layout);
  await frames();
  for (const [key, act] of edits) {
    await page.click(`${row(await idOf(typeOf[key]))} .layer-name`);
    await page.evaluate((act) => {
      const change = (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event(el.type === "color" ? "input" : "change", { bubbles: true }));
      };
      new Function("change", act)(change);
    }, act);
    await frames();
    const cached = await snapshot();
    await fresh();
    assert.deepEqual(await snapshot(), cached, `${layout}: ${act} — cached build differs from a full rebuild`);
    checked++;
  }
  // Undo the edits for the next layout.
  await page.evaluate(() => {
    const a = window.taijitree;
    for (const l of a.layers.filter((l) => l.type.startsWith("extra_"))) a.setLayerParams(l.id, { track: null, width: null, alpha: 1 });
  });
}
counts.cachedVsFresh = checked;

// 5. The code panel, updated line by line throughout, shows exactly the code generated from the final configuration.
await frames();
assert.equal(await code(), generateR(JSON.parse(await config())).code, "code panel differs from the generated R code");
assert.deepEqual(errors, []);
console.log(`e2e-layer-ui: ok (${counts.cachedVsFresh} cached-vs-fresh comparisons on 5 layouts)`);
await browser.close();
