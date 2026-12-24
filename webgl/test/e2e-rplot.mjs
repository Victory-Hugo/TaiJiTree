// R plot -> Studio project -> Studio (editable) -> R code -> R plot, and the Studio -> R code -> Studio round trip of the
// imported figure.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { gunzipSync, gzipSync } from "node:zlib";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const dir = mkdtempSync(join(tmpdir(), "tt-rplot-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);

function run(script) {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

const setup = `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
set.seed(3)
tr <- ape::rtree(200)
n <- 200 + tr$Nnode
nd <- data.frame(node = seq_len(n), grp = sample(c("a", "b", NA), n, TRUE), val = runif(n))
tips <- data.frame(label = tr$tip.label, score = runif(200), cat = sample(c("x", "y"), 200, TRUE))
reps <- data.frame(sample = rep(tr$tip.label[1:30], each = 3), measure = runif(90))
kids <- descendant_tip_counts(tr)
inner <- (201:n)[kids[201:n] >= 4 & kids[201:n] <= 10]
tx <- taijitree(tr, verbose = FALSE)
apart <- function(a, b) !(a %in% highlight_descendant_nodes(tx, b)) && !(b %in% highlight_descendant_nodes(tx, a))
pick <- integer(0)
for (v in inner) if (all(vapply(pick, apart, logical(1), v))) pick <- c(pick, v)
`;
const LAYOUTS = { rectangular: "add_rectangular_tree", fan: "add_fan_tree", circular: "add_circular_tree", ape: "add_ape_tree", radial: "add_radial_tree", inward_circular: "add_inward_circular_tree", slanted: "add_slanted_tree", dendrogram: "add_dendrogram_tree" };
const plots = Object.fromEntries(
  Object.entries(LAYOUTS).map(([layout, fn]) => [
    layout,
    `p <- taijitree(tr, verbose = FALSE${layout === "slanted" ? ', branch.length = "none"' : ""}) |> add_extra_data(nd, by = "node") |>
  ${fn}(color = grp, palette = c(a = "#1B9E77", b = "#D95F02"), na_color = "grey80"${layout === "fan" ? ", open_angle = 40" : ""}, collapse_nodes = pick[1:2]${layout === "rectangular" ? ', collapse_fill_color = c("red", NA), collapse_alpha = 0.6' : ""}) |>
  add_highlight(node = pick[3], fill_color = "#CC6677", to_bottom = TRUE) |>
  add_highlight(node = pick[4], alpha = 0.3) |>
  ${layout === "ape" ? "" : 'add_clade_label(node = pick[5], label = "中文 Clade \\"x\\"") |>'}
  add_tip_labels(fontsize = 3, color = grp) |>
  add_tip_points(color = val, palette = "viridis", size = 1) |>
  add_node_points(shape = "square") |>
  adjust_legend_title("Value", field = "val") |>
  adjust_legend_position("bottom") |>
  adjust_tree_theme(bgcolor = "#FAFAFA")${["rectangular", "circular", "fan"].includes(layout) ? ` |>
  add_extra_heatmap(data = tips, by = "label", columns = c("score")) |>
  add_extra_boxplot(data = reps, by = c(label = "sample"), value = measure)` : ""}`,
  ])
);

// Facts of an R object that the Studio figure and the regenerated object must keep.
const facts = `
facts <- function(p) {
  ph <- p$tree
  list(layout = p$layout, collapse = sort(as.integer(p$collapse_state$nodes)), types = vapply(p$layers, \`[[\`, "", "type"),
       n = length(ph$tip.label) + ph$Nnode, edge = ph$edge, length = ph$edge.length, tips = ph$tip.label,
       lengthSpec = p$branch_length_spec, issues = character(0))
}
sig <- function(p) {
  one <- function(l) {
    q <- l$params
    v <- function(x) paste(unlist(x), collapse = ",")
    paste(l$type, v(q$node), v(q$nodes), v(q$label), v(q$fill), v(q$alpha), v(q$fontsize), v(q$size), v(q$shape),
          v(q$color_spec$value), v(q$color_spec$type), v(q$color_spec$palette_spec), v(q$columns), v(q$value), sep = "|")
  }
  vapply(p$layers, one, "")
}
summ <- function(p) list(layout = p$layout, open = p$layout_params$open_angle, collapse = sort(as.integer(p$collapse_state$nodes)),
  sig = sig(p), branch = c(p$branch_color$type, p$branch_color$value, unlist(p$branch_color$palette_spec), p$branch_color$na_color),
  coords = round(p$layout_data[order(p$layout_data$node), c("x", "y")], 6),
  theme = p$theme_params[c("preset", "bgcolor")], legend = list(p$legend_position, p$legend_titles),
  fill = list(ifelse(is.na(p$layout_params$collapse_fill_color), NA, webgl_hex(p$layout_params$collapse_fill_color %||% NA)), p$layout_params$collapse_alpha),
  bl = p$branch_length_spec)
`;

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

for (const [layout, draw] of Object.entries(plots)) {
  const project = join(dir, `${layout}.taijitree.gz`);
  const factsFile = join(dir, `${layout}.json`);
  run(`${setup}
${facts}
${draw}
issues <- export_studio_project(p, "${project}")
f <- facts(p)
f$issues <- issues
writeLines(jsonlite::toJSON(f, auto_unbox = TRUE, digits = NA), "${factsFile}")
`);
  const r = JSON.parse(readFileSync(factsFile, "utf8"));
  await page.setInputFiles("#projectFile", project);
  await page.click("#projectDlgDiscard");
  await page.waitForFunction((l) => window.taijitree.layout === l && window.taijitree.source.kind === "widget", layout);
  await settle();
  const s = await page.evaluate(() => {
    const a = window.taijitree;
    const t = a.tree;
    const ids = [];
    const lengths = {};
    const labels = {};
    for (let v = 0; v < t.N; v++) {
      const id = t.nodeId[v];
      ids.push(id);
      if (v !== t.root) lengths[id] = a.branchLoaded[v];
      if (v < t.n) labels[id] = t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
    }
    const parents = {};
    for (let v = 0; v < t.N; v++) if (v !== t.root) parents[t.nodeId[v]] = t.nodeId[t.parent[v]];
    const cfg = a.exportConfig();
    return { N: t.N, ids: ids.sort((x, y) => x - y), lengths, labels, parents, layout: a.layout, types: cfg.layers.map((l) => l.type), collapse: [...cfg.collapse.nodes].sort((x, y) => x - y), mode: a.branchMode, tables: a.extraData.size, error: document.querySelector("#error").hidden ? null : document.querySelector("#errorText").textContent };
  });
  assert.equal(s.layout, layout);
  assert.equal(s.N, r.n, `${layout}: node count`);
  assert.deepEqual(s.ids, Array.from({ length: r.n }, (_, i) => i + 1), `${layout}: node numbers`);
  for (let e = 0; e < r.edge.length; e++) {
    const [pa, ch] = r.edge[e];
    assert.equal(s.parents[ch], pa, `${layout}: parent of ${ch}`);
    if (r.lengthSpec === "branch.length") assert.ok(Math.abs(s.lengths[ch] - r.length[e]) < 1e-6, `${layout}: length of ${ch}`);
  }
  r.tips.forEach((l, i) => assert.equal(s.labels[i + 1], l, `${layout}: tip ${i + 1}`));
  assert.deepEqual(s.types, r.types, `${layout}: layer order`);
  assert.deepEqual(s.collapse, r.collapse, `${layout}: collapsed clades`);
  if (r.lengthSpec === "none") assert.equal(s.mode.mode, "none");
  assert.equal(s.error, null, `${layout}: ${s.error}`);
  assert.deepEqual(r.issues, []);

  // Studio -> R code -> R plot: the regenerated object draws the same figure.
  const code = await page.textContent("#codeText");
  if (process.env.SHOW) console.log(code);
  const out = run(`${setup}
${facts}
${draw}
orig <- p
g <- local({
${code.replace(/^library\(taijitree\)\n/, "")}
})
a <- summ(orig); b <- summ(g)
for (k in names(a)) if (!isTRUE(all.equal(a[[k]], b[[k]], check.attributes = FALSE))) cat("DIFF", k, "\\n", paste(capture.output(str(a[[k]])), collapse = "\\n"), "\\n", paste(capture.output(str(b[[k]])), collapse = "\\n"), "\\n")
cat("DONE\\n")
`);
  assert.ok(out.includes("DONE"), out);
  assert.ok(!out.includes("DIFF"), `${layout}:\n${out}\n${code}`);

  // Studio -> R code -> Studio with the node numbers of the R object.
  const before = await page.evaluate(() => window.taijitree.exportConfig());
  const applied = await page.evaluate(async (t) => {
    const r = await window.taijitreeGui.applyCode(t);
    return { ok: r.ok, error: r.error ? `${r.error.code} ${JSON.stringify(r.error.detail)} ${JSON.stringify(r.error.pos)}` : null };
  }, code);
  assert.ok(applied.ok, `${layout}: ${applied.error}`);
  await settle();
  assert.equal(await page.textContent("#codeText"), code, `${layout}: code after applying it`);
  const after = await page.evaluate(() => window.taijitree.exportConfig());
  assert.deepEqual(after.layers.map((l) => l.type), before.layers.map((l) => l.type), `${layout}: layers after applying the code`);
  assert.deepEqual(after.collapse.nodes, before.collapse.nodes);
  assert.deepEqual([after.layout, after.openAngle, after.lineWidth, after.theme], [before.layout, before.openAngle, before.lineWidth, before.theme]);
  console.log(`${layout}: ok`);
}
// Settings the project cannot carry are listed when it opens; an inconsistent project is refused and the workspace stays.
const partial = join(dir, "partial.taijitree.gz");
run(`${setup}
p <- taijitree(tr, verbose = FALSE) |> add_equal_angle_tree(show_all_tip = TRUE) |> adjust_tree_theme(panel.grid = ggplot2::element_blank())
suppressWarnings(export_studio_project(p, "${partial}"))
`);
let omission;
page.once("dialog", async d => { omission = d.message(); await d.accept(); });
await page.setInputFiles("#projectFile", partial);
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.layout === "ape" && document.querySelector("#errorText").textContent);
assert.match(omission, /equal_angle.*panel\.grid/);
assert.match(await page.textContent("#errorText"), /equal_angle.*panel\.grid/);
const keep = await page.evaluate(() => JSON.stringify(window.taijitree.exportConfig()));
const doc = JSON.parse(gunzipSync(readFileSync(partial)).toString("utf8"));
doc.plot.collapse_nodes = [99999];
const broken = join(dir, "broken.taijitree.gz");
writeFileSync(broken, gzipSync(Buffer.from(JSON.stringify(doc))));
await page.setInputFiles("#projectFile", broken);
await page.waitForFunction(() => /99999/.test(document.querySelector("#errorText").textContent));
assert.equal(await page.isVisible("#projectDlg"), false);
assert.equal(await page.evaluate(() => JSON.stringify(window.taijitree.exportConfig())), keep);
const tables = join(dir, "tables.taijitree.gz");
run(`${setup}
panel <- function(value) {
  d <- data.frame(label = tr$tip.label, x = rep(value, 200))
  taijitree(tr) |> add_rectangular_tree(show_all_tip = TRUE) |>
    add_extra_heatmap(data = d, by = "label", columns = "x")
}
taijifigure() |> add_tree_panel(panel(1), id = "tree1") |>
  add_tree_panel(panel(2), id = "tree2") |> export_studio_project("${tables}")
`);
await page.setInputFiles("#projectFile", tables);
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.panels.length === 2 && document.querySelector("#sBusy").hidden);
assert.deepEqual(await page.evaluate(() => window.taijitreeGui.figure.panels.map(({ app }) => {
  const key = app.layers.find(l => l.type === "extra_heatmap").params.data;
  return app.extraData.get(key).table.columns[1].values[0];
})), [1, 2]);
console.log("project checks: ok");

assert.deepEqual(errors, []);
await browser.close();
