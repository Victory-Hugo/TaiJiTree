import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { generate } from "../tools/trees.mjs";
import { openGroups, mapColor } from "./gui.mjs";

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
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await openGroups(page, "legend", "branches", "tipLabels", "tipSymbols", "nodeSymbols");
const N = 200;
await page.evaluate((t) => window.taijitree.load(t), generate("random", N, 3));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};

const dir = mkdtempSync(join(tmpdir(), "tt-meta-"));
const labels = await page.evaluate(() => {
  const a = window.taijitree;
  const out = [];
  for (let i = 0; i < a.tree.n; i++) out.push(a.tree.labelText.slice(a.tree.labelOff[i], a.tree.labelOff[i + 1]));
  return out;
});
const rows = labels.map((l, i) => `${l},${i % 17 === 0 ? "NA" : (i / N) * 10},${["x", "y", "z"][i % 3]}`);
const csv = join(dir, "meta.csv");
writeFileSync(csv, ["label,dnds,group", ...rows].join("\n"));
// Data are imported under "Extra data" on the right; every table is joined to the tree by its recommended key (label here).
await page.setInputFiles("#dvImportFile", csv);
await page.waitForFunction(() => window.taijitree.extraData.size === 1);
const tid = await page.evaluate(() => [...window.taijitree.extraData.keys()][0]);
await page.click("#toggleData");
await page.click("#dvTabExtra");
await frames();
assert.match(await page.textContent("#dvInfo"), /meta · 200 行 · 3 列/);
assert.match(await page.textContent("#metaReport"), /匹配 200\/200 个末端节点（100\.0%）/);
assert.equal(await page.inputValue("#metaDataBy"), "label");
assert.equal(await page.locator("#dvJoin").count(), 0);
await page.click("#dvClose");
await page.waitForFunction(() => document.getElementById("dataViewer").getBoundingClientRect().width === 0);

const px = (id, rgb, tol = 24) =>
  page.evaluate(
    ([rgb, tol]) => {
      window.taijitree.renderNow(true);
      const { canvas: c, g } = window.tt.composite();
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let hit = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        if (Math.abs(d[i] - rgb[0]) <= tol && Math.abs(d[i + 1] - rgb[1]) <= tol && Math.abs(d[i + 2] - rgb[2]) <= tol) hit++;
      }
      return hit;
    },
    [rgb, tol]
  );
// Show a layer of the given kind (add it if missing) and select it; its parameter panel opens.
const sel = async (key) => {
  await page.evaluate((k) => window.taijitree.selectLayer(window.tt.style(k, { on: true })), key);
  await frames();
};

// Branches coloured by a continuous field: the default palette goes from blue to dark red, missing values are gray.
await mapColor(page, "branch", tid, "dnds");
await frames();
assert.equal(await page.isVisible("#branchMapOpts"), true);
assert.equal(await page.isVisible("#branchColorRow"), false);
assert.ok((await px("gl", [36, 100, 171])) > 20, "低值端为蓝");
assert.ok((await px("gl", [102, 0, 32])) > 20, "高值端为深红");
assert.match(await code(), /add_extra_data\("meta\.csv", by = "label"\) \|>\n {2}add_rectangular_tree\(color = dnds, ladderize = FALSE, show_all_tip = TRUE\)/);
const legend = await page.evaluate(() => window.taijitree.legends.map((l) => [l.kind, l.title, l.keys.map(window.tt.keyName)]));
assert.deepEqual(legend, [["continuous", "dnds", ["branch"]]]);

// Palette switching and missing value colour
const before = await px("gl", [36, 100, 171]);
await page.selectOption("#branchPalette", "viridis");
await frames();
assert.ok((await px("gl", [36, 100, 171])) < before / 2, "换色板后默认蓝色减少");
assert.ok((await px("gl", [68, 1, 84])) > 20, "viridis 低值端为紫");
await page.fill("#branchNa", "#ff00ff");
await page.dispatchEvent("#branchNa", "input");
await frames();
assert.match(await code(), /color = dnds, palette = "viridis", na_color = "#FF00FF"/);
await page.selectOption("#branchPalette", "VanGogh1");
await frames();
assert.match(await code(), /color = dnds, palette = "VanGogh1", na_color = "#FF00FF"/);
await page.selectOption("#branchPalette", "viridis");
await frames();

// Categorical field: tip points and labels share one legend, palettes are filtered by type.
await sel("tipPoints");
await mapColor(page, "tipPoints", tid, "group");
await sel("tipLabels");
await mapColor(page, "tipLabels", tid, "group");
await frames();
await sel("tipPoints");
const palOptions = await page.$$eval("#tipPointsPalette optgroup", (g) => g.map((x) => x.label));
assert.deepEqual(palOptions, ["离散", "MetBrewer", "lisa", "自定义"]);
const kinds = await page.evaluate(() => window.taijitree.legends.map((l) => [l.kind, l.keys.map(window.tt.keyName).join("+")]));
assert.deepEqual(kinds, [["continuous", "branch"], ["discrete", "tip_points+tip_labels"]]);
await page.selectOption("#tipPointsPalette", "okabeito");
await frames();
const c = await code();
assert.match(c, /add_tip_points\(color = group, palette = "okabeito"\)/);
assert.match(c, /add_tip_labels\(color = group\)/);
await page.selectOption("#tipPointsPalette", "PabloPicasso");
await frames();
assert.match(await code(), /add_tip_points\(color = group, palette = "PabloPicasso"\)/);
await page.selectOption("#tipPointsPalette", "okabeito");
await frames();
// Selecting the same field again reuses the palette of the existing layer and shares the scale; changing the palette separately splits them.
await sel("tipLabels");
await page.selectOption("#tipLabelsBy", "");
await page.selectOption("#tipLabelsBy", "group");
await frames();
assert.match(await code(), /add_tip_labels\(color = group, palette = "okabeito"\)/);
assert.deepEqual(await page.evaluate(() => window.taijitree.legends.map((l) => l.keys.map(window.tt.keyName).join("+"))), ["branch", "tip_points+tip_labels"]);
await page.selectOption("#tipLabelsPalette", "");
await frames();
assert.deepEqual(await page.evaluate(() => window.taijitree.legends.map((l) => l.keys.map(window.tt.keyName).join("+"))), ["branch", "tip_points", "tip_labels"]);
await page.selectOption("#tipLabelsPalette", "okabeito");
await frames();

// Legend position and title enter the code; visible in every layout without errors.
assert.deepEqual(await page.$$eval('#legendList input[type="text"]', (l) => l.map((i) => [i.dataset.field, i.placeholder, i.value])), [["dnds", "dnds", ""], ["group", "group", ""]]);
await page.fill('#legendList input[type="text"][data-field="dnds"]', "Rate");
await page.dispatchEvent('#legendList input[type="text"][data-field="dnds"]', "change");
await page.selectOption("#legendPos", "bottom");
await frames();
assert.deepEqual(await page.evaluate(() => window.taijitree.legends.map((l) => [l.field, l.title])), [["dnds", "Rate"], ["group", "group"]]);
assert.match(await code(), /adjust_legend_title\("Rate", field = "dnds"\) \|>\n {2}adjust_legend_position\("bottom"\)/);
// The legend of another field is renamed separately without affecting others (legends of the same field share a title, consistent with R colour scales of the same name); resetting to the field name deletes the custom title.
await page.fill('#legendList input[type="text"][data-field="group"]', "Cluster");
await page.dispatchEvent('#legendList input[type="text"][data-field="group"]', "change");
await frames();
assert.deepEqual(await page.evaluate(() => window.taijitree.legends.map((l) => l.title)), ["Rate", "Cluster"]);
assert.match(await code(), /adjust_legend_title\("Rate", field = "dnds"\) \|>\n {2}adjust_legend_title\("Cluster", field = "group"\)/);
await page.fill('#legendList input[type="text"][data-field="dnds"]', "dnds");
await page.dispatchEvent('#legendList input[type="text"][data-field="dnds"]', "change");
await frames();
assert.deepEqual(await page.evaluate(() => [window.taijitree.legend.titles, window.taijitree.legends.map((l) => l.title)]), [{ group: "Cluster" }, ["dnds", "Cluster"]]);
await page.fill('#legendList input[type="text"][data-field="dnds"]', "Rate");
await page.dispatchEvent('#legendList input[type="text"][data-field="dnds"]', "change");
await frames();
// The title is kept after changing the colour mapping and after switching layouts.
for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"]) {
  await page.click(`#layoutMode button[data-value="${layout}"]`);
  await frames();
  assert.ok((await px("gl", [68, 1, 84], 40)) + (await px("gl", [253, 231, 37], 40)) > 20, `${layout}: 分支映射颜色可见`);
}
await page.click(`#layoutMode button[data-value="rectangular"]`);
assert.deepEqual(await page.evaluate(() => window.taijitree.legends.map((l) => l.title)), ["Rate", "Cluster"]);

// The legend appears in the overlay and in the exported PNG.
const legendPixels = await page.evaluate(() => {
  const a = window.taijitree;
  const c = a.snapshot(1);
  const g = c.getContext("2d");
  const d = g.getImageData(0, c.height - 120, c.width, 120).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] + d[i + 1] + d[i + 2] < 600) n++;
  return n;
});
assert.ok(legendPixels > 200, "导出的 PNG 底部应含图例");

// Back to a fixed colour.
await page.selectOption("#branchMode", "fixed");
await frames();
assert.equal(await page.isVisible("#branchColorRow"), true);
await page.fill("#branchColor", "#cc0000");
await page.dispatchEvent("#branchColor", "input");
await frames();
assert.match(await code(), /add_rectangular_tree\(color = "#CC0000", ladderize = FALSE/);
assert.ok((await px("gl", [204, 0, 0], 12)) > 100, "固定分支色生效");

// Collapsed wedges: fill colour, border colour and opacity enter the code.
await openGroups(page, "collapse");
await page.evaluate(() => window.taijitree.collapseBySize(10));
await frames();
await page.fill("#wedgeFill", "#ffcc00");
await page.dispatchEvent("#wedgeFill", "input");
await page.fill("#wedgeAlpha", "0.5");
await page.dispatchEvent("#wedgeAlpha", "change");
await frames();
assert.match(await code(), /collapse_fill_color = "#FFCC00"/);
assert.match(await code(), /collapse_alpha = 0\.5/);
assert.ok((await px("gl", [255, 230, 128], 40)) > 20, "楔形使用新填充色");
await page.evaluate(() => window.taijitree.expandAll());

// After the table is removed its mappings draw fixed colours and say that the table is gone; no other source takes over.
await page.evaluate((id) => window.taijitree.removeTable(id), tid);
await frames();
await sel("tipPoints");
assert.equal(await page.inputValue("#tipPointsBy"), "");
assert.match(await page.textContent("#tipPointsMapHint"), /已删除/);
assert.doesNotMatch(await code(), /add_extra_data|color = group/);

// English interface
await page.click('#lang button[data-lang="en"]');
await frames();
assert.equal(await page.textContent("#gh-legend > span"), "Legend");
assert.equal(await page.textContent("#dvTabExtra > span:first-child"), "Data tables");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("e2e-mapping ok");
