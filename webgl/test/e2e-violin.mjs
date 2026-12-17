// Peripheral violins: GUI adding, switching between raw values and precomputed density curves, scaling mode / quantile lines / bandwidth, all layouts, collapse,
// SVG / PDF / full-tree SVG export and generated R code.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, addLayer } from "./gui.mjs";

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
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "en-US", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const dir = mkdtempSync(join(tmpdir(), "tt-violin-"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = () => page.evaluate(() => document.getElementById("codeBody").textContent);
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type.startsWith("extra_") || l.type === "node_pie")) a.removeLayer(l.id);
  a.setLayout("circular");
});
await frames();
const state = (id) => page.evaluate((x) => {
  const b = window.taijitree.built.get(x);
  return { error: b?.error?.code ?? null, polys: b?.fill?.polys?.length ?? 0, over: b?.over?.length ?? 0, warnings: (b?.warnings ?? []).map((w) => w.code), legends: (b?.legends ?? []).map((l) => l.glyph) };
}, id);

await openGroups(page, "layers");
const id = await addLayer(page, "extra_violin");
await page.waitForSelector("#grp-extraViolin:not([hidden])");
await page.evaluate((x) => window.taijitree.setLayerParams(x, { data: "replicate_measurements", treeBy: "label", dataBy: "sample_id", value: "measure" }), id);
await frames();
const tips = await page.evaluate(() => window.taijitree.tree.n);
let s = await state(id);
assert.equal(s.error, null);
assert.equal(s.polys, tips, "one violin per tip");
assert.deepEqual(s.legends, ["violin"]);
assert.match(await code(), /add_extra_violin\(data = [^)]*value = measure|add_extra_violin\(value = measure/);

await page.selectOption("#extraViolin-scale", "area");
await page.fill("#extraViolin-quantiles", "0.25, 0.5, 0.75");
await page.dispatchEvent("#extraViolin-quantiles", "change");
await frames();
let src = await code();
assert.match(src, /scale = "area"/);
assert.match(src, /draw_quantiles = c\(0\.25, 0\.5, 0\.75\)/);
const withLines = (await state(id)).over;
await page.fill("#extraViolin-quantiles", "");
await page.dispatchEvent("#extraViolin-quantiles", "change");
await frames();
assert.ok(withLines >= (await state(id)).over, "quantile lines are optional");

await page.selectOption("#extraViolin-bw-mode", "value");
await page.fill("#extraViolin-bw-value", "0.8");
await page.dispatchEvent("#extraViolin-bw-value", "change");
await page.uncheck("#extraViolin-trim");
await frames();
src = await code();
assert.match(src, /trim = FALSE/);
assert.match(src, /bw = 0\.8/);

// Precomputed density curves with a sample size column.
await page.evaluate((x) => {
  const a = window.taijitree;
  const t = a.tree;
  const ids = [];
  const ys = [];
  const ds = [];
  const ns = [];
  for (let v = 0; v < t.n; v++) {
    const name = t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
    for (let k = 0; k < 15; k++) {
      ids.push(name);
      ys.push(-3 + k * 0.4);
      ds.push(Math.exp(-0.5 * (-3 + k * 0.4) ** 2));
      ns.push(10 + (v % 7));
    }
  }
  const col = (name, type, values) => ({ name, type, values });
  a.addTable({ name: "curves.csv", file: "curves.csv", format: "csv", table: { columns: [col("sample_id", "chr", ids), col("y", "num", ys), col("d", "num", ds), col("n", "num", ns)], nrow: ids.length } }, "curves");
  a.setLayerParams(x, { data: "curves", value: null, stats: { y: "y", density: "d", n: "n" }, scale: "count" });
}, id);
await frames();
s = await state(id);
assert.equal(s.error, null, JSON.stringify(s));
assert.equal(s.polys, tips);
src = await code();
assert.match(src, /stats = c\(y = "y", density = "d", n = "n"\)/);
assert.match(src, /scale = "count"/);
assert.doesNotMatch(src, /bw = /);
await page.evaluate((x) => window.taijitree.setLayerParams(x, { stats: { y: "y", density: "d", n: null } }), id);
await frames();
assert.equal((await state(id)).error, "violinNeedN");

// Every layout draws the violins.
await page.evaluate((x) => window.taijitree.setLayerParams(x, { stats: { y: "y", density: "d", n: "n" }, fillField: null, drawQuantiles: [0.5], saturation: 0.6 }), id);
for (const layout of ["rectangular", "circular", "fan", "radial", "dendrogram", "slanted"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await frames();
  s = await state(id);
  assert.equal(s.error, null, `${layout}: ${JSON.stringify(s)}`);
  assert.equal(s.polys, tips, layout);
}
await page.evaluate(() => window.taijitree.setLayout("circular"));
await frames();

// Exports carry the violins.
await page.evaluate(() => window.taijitree.fit());
await frames();
const saved = async (button) => {
  await page.click("#exportMenu");
  if (button === "#exportSvgFull") {
    await page.click(button);
    button = "#exportSvgFullRun";
  }
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return file;
};
const svg = readFileSync(await saved("#exportSvg"), "utf8");
assert.match(svg, /<polygon|<path/);
assert.match(svg, /#90b4d2/i, "violin fill colour in the SVG");
assert.equal(readFileSync(await saved("#exportPdf")).subarray(0, 4).toString(), "%PDF");
assert.ok(readFileSync(await saved("#exportSvgFull"), "utf8").length > 1000);
assert.deepEqual(errors, []);
await browser.close();
console.log("外围小提琴图 e2e 通过：添加、原始 / 预计算切换、缩放方式、分位线、带宽、各布局、SVG / PDF 导出、R 代码");
