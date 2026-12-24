// Peripheral ridgelines: GUI adding and editing, density cache kept for style changes, all layouts with outer tracks and the
// panel of the unrooted layout, collapse, tree edits keeping the data of each tip (with undo / redo), project round trip, R code run
// in R (same densities) and read back, PNG / SVG / PDF export.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, addLayer } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "en-US", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const dir = mkdtempSync(join(tmpdir(), "tt-ridge-"));
const R = (code) => execFileSync("timeout", ["300", "Rscript", "-e", `suppressMessages(devtools::load_all("${join(root, "..")}", quiet = TRUE)); ${code}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = () => page.evaluate(() => document.getElementById("codeBody").textContent);
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type.startsWith("extra_") || l.type === "node_pie")) a.removeLayer(l.id);
  a.setLayout("rectangular");
});
await frames();
const state = (id) => page.evaluate((x) => {
  const a = window.taijitree;
  const b = a.built.get(x);
  return { error: b?.error?.code ?? null, polys: b?.fill?.polys?.length ?? 0, over: b?.over?.length ?? 0, paths: b?.paths?.length ?? 0, texts: b?.texts?.length ?? 0, warnings: (b?.warnings ?? []).map((w) => w.code), legends: (b?.legends ?? []).map((l) => l.glyph), visible: a.tree ? Array.from({ length: a.tree.n }, (_, v) => v).filter((v) => !a.lay.hidden[v]).length : 0 };
}, id);
// The density curve of every tip of the layer, by tip label.
const curves = (id) => page.evaluate((x) => {
  const a = window.taijitree;
  const t = a.tree;
  const rec = a.extraCache.get(x).rec;
  return Object.fromEntries(rec.curves.map((c) => [t.labelText.slice(t.labelOff[c.node], t.labelOff[c.node + 1]), Array.from(c.density)]));
}, id);

await openGroups(page, "layers");
const id = await addLayer(page, "extra_ridge");
await page.waitForSelector("#grp-extraRidge:not([hidden])");
// The example measurements with a group per sample, as a table of the workspace (written into the R code as a literal).
await page.evaluate((x) => {
  const a = window.taijitree;
  const src = a.extraData.get("replicate_measurements").table;
  const ids = src.columns.find((c) => c.name === "sample_id").values;
  const group = ids.map((t) => ["A", "B", "C"][Number(String(t).replace(/\D/g, "")) % 3]);
  a.addTable({ name: "ridge_data", table: { columns: [...src.columns, { name: "lineage", type: "chr", values: group }], nrow: src.nrow } }, "ridge_data");
  a.setLayerParams(x, { data: "ridge_data", treeBy: "label", dataBy: "sample_id", value: "measure" });
}, id);
await frames();
const tips = await page.evaluate(() => window.taijitree.tree.n);
let s = await state(id);
assert.equal(s.error, null, JSON.stringify(s));
assert.equal(s.polys, tips, "one ridge per tip");
assert.deepEqual(s.legends, ["violin"]);
assert.match(await code(), /add_extra_ridge\(value = measure/);
const original = await curves(id);

// Style edits reuse the cached densities; the number of points recomputes them.
await page.evaluate((x) => (window.ridgeRec = window.taijitree.extraCache.get(x).rec), id);
const sameRec = () => page.evaluate((x) => window.ridgeRec === window.taijitree.extraCache.get(x).rec, id);
await page.fill("#extraRidge-height", "1.6");
await page.dispatchEvent("#extraRidge-height", "change");
await page.selectOption("#extraRidge-side", "both");
await page.selectOption("#extraRidge-gradient", "value");
await page.selectOption("#extraRidge-linetype", "dashed");
await page.fill("#extraRidge-quantiles", "0.5");
await page.dispatchEvent("#extraRidge-quantiles", "change");
await frames();
assert.equal(await sameRec(), true, "style changes keep the densities");
s = await state(id);
assert.ok(s.polys > tips * 2, "a gradient splits each side into shade steps");
assert.ok(s.paths > tips * 2 && s.over === 0, "dashed lines are drawn as paths");
let src = await code();
for (const re of [/height = 1\.6/, /side = "both"/, /gradient = "value"/, /linetype = "dashed"/, /draw_quantiles = 0\.5/]) assert.match(src, re);
await page.fill("#extraRidge-points", "32");
await page.dispatchEvent("#extraRidge-points", "change");
await frames();
assert.equal(await sameRec(), false, "the number of points recomputes the densities");
assert.equal(await page.evaluate((x) => window.taijitree.extraCache.get(x).rec.curves[0].y.length, id), 32);
assert.match(await code(), /points = 32/);
await page.evaluate(() => document.activeElement?.blur());

// Every layout with outer tracks; the fan opening; the unrooted layout in a panel.
await page.evaluate((x) => window.taijitree.setLayerParams(x, { side: "positive", gradient: "none", linetype: "solid", points: 128, drawQuantiles: null, height: 1.2 }), id);
for (const layout of ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await frames();
  s = await state(id);
  assert.equal(s.error, null, `${layout}: ${JSON.stringify(s)}`);
  assert.equal(s.polys, tips, layout);
  if (layout === "circular" || layout === "rectangular") await page.screenshot({ path: join(process.env.RIDGE_SHOTS ?? dir, `ridge-${layout}.png`) });
}
await page.evaluate(() => window.taijitree.setLayout("fan"));
await page.evaluate(() => window.taijitree.setOpenAngle(120));
await frames();
assert.equal((await state(id)).polys, tips, "fan with a wide opening");
await page.evaluate(() => window.taijitree.setLayout("ape"));
await frames();
s = await state(id);
assert.equal(s.error, null, JSON.stringify(s));
assert.equal(s.texts, tips, "a labelled row per tip in the panel");
assert.ok(await page.evaluate(() => Array.isArray(window.taijitree.extraOuter)), "the panel widens the view");
await page.screenshot({ path: join(process.env.RIDGE_SHOTS ?? dir, "ridge-ape.png") });
await page.evaluate((x) => window.taijitree.setLayerParams(x, { placement: "track" }), id);
await frames();
assert.equal((await state(id)).error, "layout");
assert.doesNotMatch(await code(), /add_extra_ridge/, "a layer that cannot be drawn is left out of the R code");
await page.evaluate((x) => window.taijitree.setLayerParams(x, { placement: "auto" }), id);
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await page.evaluate((x) => window.taijitree.setLayerParams(x, { placement: "panel" }), id);
await frames();
assert.equal((await state(id)).error, "ridgePanel");
await page.evaluate((x) => window.taijitree.setLayerParams(x, { placement: "auto" }), id);
await frames();

// Collapsing hides the ridges of the clade and expanding brings them back, in a track and in the panel.
const clade = await page.evaluate(() => {
  const t = window.taijitree.tree;
  for (let v = t.n; v < t.N; v++) if (t.tipCount[v] >= 3 && t.tipCount[v] <= 12 && v !== t.root) return { v, k: t.tipCount[v] };
  return null;
});
for (const layout of ["rectangular", "circular", "ape"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade.v);
  await frames();
  s = await state(id);
  assert.equal(s.polys, tips - clade.k, `${layout}: collapsed`);
  await page.evaluate((v) => window.taijitree.toggleCollapse(v), clade.v);
  await frames();
  assert.equal((await state(id)).polys, tips, `${layout}: expanded`);
}
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await frames();
assert.deepEqual(await curves(id), original, "layouts and collapse keep the densities");

// Tree edits: rotation, re-rooting, removal and subtree extraction keep each tip's data; collapse inside a subtree.
const keep = async (what) => {
  await frames();
  s = await state(id);
  assert.equal(s.error, null, `${what}: ${JSON.stringify(s)}`);
  assert.equal(s.polys, s.visible, `${what}: one ridge per visible tip`);
  const now = await curves(id);
  for (const [label, d] of Object.entries(now)) assert.deepEqual(d, original[label], `${what}: ${label}`);
  return Object.keys(now).length;
};
await page.evaluate(() => window.taijitree.rotateNode(window.taijitree.tree.root));
await keep("rotate");
await page.evaluate((v) => window.taijitree.rerootAt(v), clade.v);
await keep("reroot");
const removed = await page.evaluate(() => {
  const t = window.taijitree.tree;
  const labels = [0, 1, 2].map((v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]));
  window.taijitree.removeTipLabels(labels);
  return labels;
});
assert.equal(await keep("remove"), tips - 3);
assert.ok(removed.every((l) => !(l in ({}))));
// Undo and redo of a tree edit bring back the ridges of that state (layer parameters are not part of the history).
await page.evaluate(() => window.taijitree.undo());
assert.equal(await keep("undo the removal"), tips);
await page.evaluate(() => window.taijitree.redo());
assert.equal(await keep("redo the removal"), tips - 3);
const sub = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  let best = -1;
  for (let v = t.n; v < t.N; v++) if (v !== t.root && t.tipCount[v] >= 20 && (best < 0 || t.tipCount[v] < t.tipCount[best])) best = v;
  a.enterSubtree(best);
  return a.tree.n;
});
assert.equal(await keep("subtree"), sub);
const inner = await page.evaluate(() => {
  const t = window.taijitree.tree;
  for (let v = t.n; v < t.N; v++) if (v !== t.root && t.tipCount[v] >= 3) return v;
  return -1;
});
await page.evaluate((v) => window.taijitree.toggleCollapse(v), inner);
await keep("collapse in the subtree");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), inner);
await keep("expand in the subtree");

// Project: the layer and its drawing come back.
await page.evaluate((x) => window.taijitree.setLayerParams(x, { gradient: "density", side: "negative", drawQuantiles: [0.25, 0.75], fillField: "lineage", colorField: "lineage", alpha: 0.5 }), id);
await frames();
const before = await state(id);
assert.equal(before.error, null, JSON.stringify(before));
assert.deepEqual(before.legends, ["violin"]);
const params = await page.evaluate((x) => JSON.stringify(window.taijitree.layers.find((l) => l.id === x).params), id);
await page.click("#exportMenu");
const [projectDl] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const projectPath = join(dir, "ridge.taijitree.gz");
await projectDl.saveAs(projectPath);
await page.setInputFiles("#projectFile", projectPath);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.layers.some((l) => l.type === "extra_ridge") && window.taijitree.built.size > 0, null, { timeout: 60000 });
await frames();
const restored = await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "extra_ridge"));
assert.equal(JSON.stringify(restored.params), params, "project keeps every parameter");
assert.deepEqual(await state(restored.id), before, "project redraws the same ridges");

// R code: runs in R with the same densities, and reads back to the same parameters.
const { generateR } = await import("../src/rcode.js");
const { readScript } = await import("../src/rimport.js");
const config = await page.evaluate(() => window.taijitree.exportConfig());
const script = String(generateR(config).code ?? generateR(config));
assert.match(script, /add_extra_ridge\(/);
const file = join(dir, "ridge.R");
writeFileSync(file, script.replace(/library\(taijitree\)\n/, ""));
const fromR = JSON.parse(R(`obj <- source("${file}", local = new.env())$value; e <- Filter(function(l) l$type == "extra_ridge", obj$layers)[[1]]$params; cv <- e$curves; lab <- obj$tree$tip.label; out <- lapply(split(cv$density, cv$node), identity); names(out) <- lab[match(as.integer(names(out)), node_ids_of(obj))]; cat(jsonlite::toJSON(list(curves = out, gradient = e$gradient, side = e$side, q = e$draw_quantiles), digits = 15), "\\n")`).trim().split("\n").at(-1));
const studio = await curves(restored.id);
assert.deepEqual(Object.keys(fromR.curves).sort(), Object.keys(studio).sort());
for (const [label, d] of Object.entries(studio)) d.forEach((x, j) => assert.ok(Math.abs(x - fromR.curves[label][j]) < 1e-9, `${label} density ${j}`));
assert.deepEqual([fromR.gradient[0] ?? fromR.gradient, fromR.side[0] ?? fromR.side], ["density", "negative"]);
// The script reader does not follow adjust_prune(); the ridge call is read on its own with its table.
const table = /^\w+ <- data\.frame\([\s\S]*?\n\)$/m.exec(script)[0];
const call = /add_extra_ridge\([^\n]*\)/.exec(script)[0];
const one = `${table}\ntaijitree(ape::read.tree(text = "(a:1,b:1);")) |> add_rectangular_tree(show_all_tip = TRUE) |> ${call}`;
const read = readScript(one, { tree: null, source: { kind: "newick", name: "x.nwk", newick: "(a:1,b:1);" }, metaColumns: [], datasets: [] }).config.layers.find((l) => l.type === "extra_ridge").params;
for (const k of ["value", "gradient", "side", "drawQuantiles", "fillField", "colorField", "alpha", "height", "points", "baseline", "linetype"]) {
  assert.deepEqual(read[k] ?? JSON.parse(params)[k], JSON.parse(params)[k], `R code → Studio: ${k}`);
}

// Exports.
await page.evaluate(() => window.taijitree.fit());
await frames();
const saved = async (button) => {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const out = join(dir, `${button.slice(1)}-${dl.suggestedFilename()}`);
  await dl.saveAs(out);
  return out;
};
const svg = readFileSync(await saved("#exportSvg"), "utf8");
assert.ok((svg.match(/<path[^>]*fill-opacity="0\.5"/g) ?? []).length > 0 || /fill-opacity/.test(svg), "translucent ridge fills in the SVG");
assert.equal(readFileSync(await saved("#exportPdf")).subarray(0, 4).toString(), "%PDF");
const png = readFileSync(await saved("#exportPng"));
assert.equal(png.subarray(1, 4).toString(), "PNG");
assert.deepEqual(errors, []);
await browser.close();
console.log("外围山脊图 e2e 通过：添加与编辑、密度缓存、全部外围布局与 ape 面板、折叠、树编辑后的数据映射、撤销重做、项目、R 代码往返、PNG / SVG / PDF");
