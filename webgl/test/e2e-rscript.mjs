import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";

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
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "en-US" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);

const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await settle();
  return page.textContent("#codeText");
};
const apply = (text) =>
  page.evaluate(async (t) => {
    const r = await window.taijitreeGui.applyCode(t);
    return { ok: r.ok, code: r.error?.code ?? null, detail: r.error?.detail ?? null, message: r.error ? String(r.error.message) : null, pos: r.error?.pos ?? null, error: document.querySelector("#codeError").textContent };
  }, text);
// Semantic state compared after a round trip: everything the configuration says, without generated ids.
const state = () =>
  page.evaluate(() => {
    const cfg = window.taijitree.exportConfig();
    // The fixed colour of a mapped layer is not drawn while the mapping is set.
    const strip = (l) => ({ type: l.type, visible: l.visible, params: l.params?.colorBy ? { ...l.params, color: null, colorRgba: null } : l.params });
    // A restored branch mapping carries its gradient flag, which the configuration also records as branch.continuous.
    if (cfg.branch.colorBy) delete cfg.branch.colorBy.continuous;
    // Settings with no effect on the figure, which R does not write: collapse styles without collapsed clades and the
    // collapse shape outside the rectangular layout (both reported in the code notes).
    if (!cfg.collapse.nodes.length) {
      cfg.collapse = { nodes: [], height: cfg.collapse.height };
      delete cfg.wedgeColors;
    }
    if (cfg.layout !== "rectangular") delete cfg.collapse.shape;
    // The fan opening is a setting of the fan layout only (R writes it for add_fan_tree()).
    return JSON.parse(JSON.stringify({ ...cfg, openAngle: cfg.layout === "fan" ? cfg.openAngle : null, layers: cfg.layers.map(strip), source: { ...cfg.source, newick: null } }));
  });

export async function roundTrip(name, setup, arg) {
  await page.evaluate(setup, arg);
  const before = await code();
  const s0 = await state();
  const r = await apply(before);
  assert.ok(r.ok, `${name}: ${JSON.stringify(r)}\n${before.split("\n").filter((l) => l.length < 2000).join("\n")}`);
  const after = await code();
  assert.equal(after, before, `${name}: code changed`);
  const s1 = await state();
  assert.deepEqual(s1, s0, `${name}: configuration changed`);
  if (process.env.SHOW) console.log(`## ${name}\n` + before.split("\n").filter((l) => !l.startsWith("tree <- ")).join("\n"));
  return before;
}

const newick = generate("random", 300, 5);
await page.evaluate((t) => window.taijitree.load(t, { name: "tree.nwk" }), newick);
await settle();

await roundTrip("default", () => {});
const pick = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const t = a.tree;
    const out = [];
    for (let v = t.n + 1; v < t.N; v++) if (t.tipCount[v] >= 4 && t.tipCount[v] <= 12) out.push(v);
    window.__nodes = out;
  });
await pick();
for (const layout of ["rectangular", "fan", "circular", "ape", "radial", "inward_circular", "slanted", "dendrogram"]) {
  await roundTrip(`layout ${layout}`, (l) => {
    const a = window.taijitree;
    a.setLayout(l);
    if (l === "fan") a.setOpenAngle(40);
    a.setLineWidth(0.7);
  }, layout);
}
const layersCode = await roundTrip("layers", () => {
  const a = window.taijitree;
  const [n1, n2, n3, n4] = window.__nodes;
  a.setLayout("rectangular");
  a.addLayer("highlight", { node: n1, fill: "#CC6677", fillRgba: [204, 102, 119, 255], alpha: 0.3 });
  a.addLayer("highlight", { node: n2, border: "#222222", borderRgba: [34, 34, 34, 255], extend: 0.1 }, { at: 0 });
  a.addLayer("balance_highlight", { node: n3 });
  a.addLayer("clade_label", { nodes: [n4], label: "Clade \"B\" 中文", color: "#8B0000", colorRgba: [139, 0, 0, 255], barOffset: 0.05, angle: "auto", hjust: 0 });
  a.addLayer("tip_points", { size: 1.5, shape: 15 });
  a.addLayer("node_points", { shape: 17, color: "#3366CC", colorRgba: [51, 102, 204, 255] });
  a.addLayer("node_labels", { fontsize: 5, hjust: 0.5 });
  a.addLayer("branch_lengths", { digits: 2 });
  a.addLayer("root_point", { size: 3 });
  a.addLayer("tip_point_lines", { linetype: "dashed" });
  a.addLayer("link", { pairs: [[n1, n3]], curve: 0.3, color: "#FF0000", colorRgba: [255, 0, 0, 255] });
  a.addLayer("annotation_text", { scope: "nodes", nodes: [n2], source: "text", text: "note" });
  a.addLayer("annotation_text", { scope: "internal", source: "node" });
  a.addLayer("scale_bar", { position: "top_right", linewidth: 1 });
  a.addLayer("scale_grid", { interval: 0.5 }, { at: 0 });
  const tl = a.layers.find((l) => l.type === "tip_labels");
  if (tl) a.setLayerParams(tl.id, { fontsize: 4, align: true, italic: true });
});
if (process.env.SHOW) console.log(layersCode);

// A table joined by tip label, mapped colours with palettes and missing-value colours, collapsed clades with their own fills.
await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const labels = [];
  for (let i = 0; i < t.n; i++) labels.push(t.labelText.slice(t.labelOff[i], t.labelOff[i + 1]));
  const grp = labels.map((_, i) => (i % 7 === 6 ? null : ["a", "b", "c"][i % 3]));
  const val = labels.map((_, i) => (i % 5) * 1.5);
  a.addTable({ name: "meta.csv", file: "meta.csv", format: "csv", table: { nrow: labels.length, columns: [{ name: "label", type: "chr", values: labels }, { name: "grp", type: "chr", values: grp }, { name: "val", type: "num", values: val }] } }, "meta");
  a.joinTable("meta", { treeBy: "label", dataBy: "label", join: "left" });
  const reps = [];
  const ids = [];
  labels.slice(0, 40).forEach((l) => [1, 2, 3].forEach((k) => (ids.push(l), reps.push(k * 0.5))));
  a.addTable({ name: "reps.csv", file: "reps.csv", format: "csv", table: { nrow: ids.length, columns: [{ name: "sample", type: "chr", values: ids }, { name: "measure", type: "num", values: reps }] } }, "reps");
});
await roundTrip("mapping", () => {
  const a = window.taijitree;
  a.setLayers(a.layers.filter((l) => ["tree", "tip_labels"].includes(l.type)));
  a.setColorBy("branch", { data: "meta", field: "grp", palette: "okabe_ito", naColor: "#999999" });
  const pts = a.addLayer("tip_points", { size: 2 });
  a.setColorBy(pts.id, { data: "meta", field: "val", palette: ["#000000", "#FF0000"], naColor: null });
  const lbl = a.layers.find((l) => l.type === "tip_labels");
  a.setColorBy(lbl.id, { data: "meta", field: "grp", palette: { a: "#1B9E77", b: "#D95F02", c: "#7570B3" }, naColor: "#CCCCCC" });
});
await roundTrip("collapse", () => {
  const a = window.taijitree;
  const t = a.tree;
  const apart = (u, v) => t.tipLo[u] + t.tipCount[u] <= t.tipLo[v] || t.tipLo[v] + t.tipCount[v] <= t.tipLo[u];
  const free = [];
  for (const v of window.__nodes) if (free.every((u) => apart(u, v))) free.push(v);
  const [n1, n2, n5] = free;
  a.toggleCollapse(n1);
  a.toggleCollapse(n2);
  a.toggleCollapse(n5);
  a.setWedgeStyle({ alpha: 0.5, border: "#333333" });
  a.wedgeStyles.set(n2, { fill: "#FF8800" });
  a.wedgeStyles.set(n5, { fillBy: { data: "meta", field: "val", from: "tips", summary: "max", palette: "viridis", naColor: null } });
  a.wedgeRev++;
  a.setWedgeMode("min");
  a.emitChange();
});
await roundTrip("outer layers", () => {
  const a = window.taijitree;
  a.expandAll();
  a.setLayout("circular");
  a.addLayer("extra_heatmap", { data: "meta", treeBy: "label", dataBy: "label", columns: ["val"], palette: "viridis", width: 0.1 });
  a.addLayer("extra_tile", { data: "meta", treeBy: "label", dataBy: "label", value: "grp", naColor: "#FFFFFF" });
  a.addLayer("extra_absolute_bar", { data: "meta", treeBy: "label", dataBy: "label", value: "val", colorField: "grp", position: "dodge" });
  a.addLayer("extra_point", { data: "meta", treeBy: "label", dataBy: "label", value: "val", sizeField: "val", sizeRange: [1, 3], shape: 17 });
  a.addLayer("extra_line", { data: "meta", treeBy: "label", dataBy: "label", value: "val", color: "#AA3377", linewidth: 0.8 });
  a.addLayer("extra_boxplot", { data: "reps", treeBy: "label", dataBy: "sample", value: "measure", fill: "#88CCEE" });
  a.addLayer("extra_violin", { data: "reps", treeBy: "label", dataBy: "sample", value: "measure", trim: false, drawQuantiles: [0.5] });
});
await roundTrip("figure settings", () => {
  const a = window.taijitree;
  a.setLayers(a.layers.filter((l) => !l.type.startsWith("extra_")));
  a.setLayout("rectangular");
  a.setTheme({ preset: "tree2", bgcolor: "#FAFAFA", fontsize: 9 });
  a.setFont({ family: "serif", size: 8, color: "#333333", bold: true });
  a.setOrientation({ angle: 90, mirror: "horizontal" });
  a.setPanel({ width: 120, height: 90, unit: "mm" });
  a.setBranchLine({ linetype: "dashed", lineend: "butt" });
  a.setLegend({ position: "bottom", titles: { grp: "Group 分组" }, hidden: ["val"], textSize: 8, spacing: 4, hjust: 2 });
});
await roundTrip("local edits", () => {
  const a = window.taijitree;
  const [n1, n2, n3] = window.__nodes;
  a.setOrientation({ angle: 0, mirror: "none" });
  a.setLadderize(true, true);
  a.rotateNode(a.tree.parent[n1]);
  a.setCladeColor(n2, "#117733");
  a.setTipLabelColor(3, "#882255");
  a.setCurvature(0.4);
});
await roundTrip("reroot and removal", () => {
  const a = window.taijitree;
  a.rerootAt(window.__nodes[3]);
  a.removeTipLabels([a.tree.labelText.slice(a.tree.labelOff[5], a.tree.labelOff[6])]);
});
console.log("rscript round trips: ok");

// Edit mode: the editor keeps the user's code while the figure changes, failures leave the workspace and the code as
// they were, Cancel changes nothing.
// A restored branch mapping also records its gradient flag (as branch.continuous does).
const snapshot = () =>
  page.evaluate(() => {
    const cfg = window.taijitree.exportConfig();
    if (cfg.branch.colorBy) delete cfg.branch.colorBy.continuous;
    return JSON.stringify(cfg);
  });
// Removed tips cannot be put back on the tree in the workspace: code without the removal is refused.
const edited = await snapshot();
const refused = await apply("taijitree(tree) |> add_tree(show_all_tip = TRUE)");
assert.equal(refused.code, "topology");
assert.equal(await snapshot(), edited);
await page.evaluate((t) => window.taijitree.load(t, { name: "tree.nwk" }), newick);
await settle();
await page.click("#codeEdit");
assert.equal(await page.isVisible("#codeEditor"), true);
assert.equal(await page.isVisible("#codeBody"), false);
const generated = await page.inputValue("#codeEditor");
assert.match(generated, /add_rectangular_tree/);
await page.fill("#codeEditor", generated + "# my note\n");
await page.evaluate(() => window.taijitree.setLayout("circular"));
await settle();
assert.match(await page.inputValue("#codeEditor"), /# my note\n$/, "auto refresh must not replace edited code");
const kept = await snapshot();
for (const [bad, codeWant] of [
  ["taijitree(tree) |>\n  add_tree(show_all_tip = TRUE) |>\n  add_highlight(node = ", "unexpectedEnd"],
  ["for (i in 1:3) print(i)", "unsupportedSyntax"],
  ["taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_bogus_layer()", "unknownFunction"],
  ['m <- readr::read_csv("not_loaded.csv")\ntaijitree(tree) |> add_extra_data(m) |> add_tree(show_all_tip = TRUE)', "missingData"],
  ["taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_highlight(node = 100000)", "missingNode"],
  ["taijitree(tree) |> add_tree(color = no_such_column, show_all_tip = TRUE)", "unknownColumn"],
  ["", "empty"],
]) {
  await page.fill("#codeEditor", bad);
  await page.click("#codeApply");
  await page.waitForSelector("#codeError:not([hidden])");
  const shown = await page.textContent("#codeError");
  const r = await apply(bad);
  assert.equal(r.code, codeWant, `${bad}: ${shown}`);
  assert.equal(await page.inputValue("#codeEditor"), bad, "the code stays for editing");
  assert.equal(await snapshot(), kept, `${codeWant}: the workspace is unchanged`);
  assert.equal(await page.isVisible("#codeEditor"), true);
}
assert.match(await page.textContent("#codeError"), /empty/i);
await page.fill("#codeEditor", "taijitree(tree) |>\n  add_tree(show_all_tip = TRUE) |>\n  add_tip_points(size = rnorm(1))");
await page.click("#codeApply");
assert.match(await page.textContent("#codeError"), /^Line 3, column/);
await page.click("#codeCancel");
assert.equal(await page.isVisible("#codeEditor"), false);
assert.equal(await snapshot(), kept);
assert.match(await code(), /add_circular_tree/);

// Import R Script: the file opens in the editor and is applied with Apply.
const file = join(mkdtempSync(join(tmpdir(), "tt-rscript-")), "figure.R");
writeFileSync(file, "library(taijitree)\n\ntaijitree(tree) |>\n  add_fan_tree(open_angle = 60, show_all_tip = TRUE) |>\n  add_tip_labels(fontsize = 5)\n");
await page.setInputFiles("#scriptFile", file);
await page.waitForSelector("#codeEditor:not([hidden])");
assert.match(await page.inputValue("#codeEditor"), /add_fan_tree\(open_angle = 60/);
await page.click("#codeApply");
await page.waitForSelector("#codeEditor", { state: "hidden" });
assert.equal(await page.evaluate(() => [window.taijitree.layout, window.taijitree.openAngle].join()), "fan,60");
assert.match(await code(), /add_fan_tree\(open_angle = 60, show_all_tip = TRUE\) \|>\n  add_tip_labels\(fontsize = 5\)\n$/);
assert.deepEqual(errors, []);
await browser.close();
