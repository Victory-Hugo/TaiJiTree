import { test } from "node:test";
import assert from "node:assert/strict";
import { parseR, tokenize, deparse, RScriptError } from "../src/rscript.js";
import { readScript } from "../src/rimport.js";
import { generateR } from "../src/rcode.js";
import { parseNewick } from "../src/model.js";

const NEWICK = "(((a:1,b:1)x:1,(c:1,d:1)y:1)z:1,(e:1,f:1)w:1,g:2);";
const tree = parseNewick(NEWICK);
const ctx = (extra = {}) => ({ tree, source: { kind: "newick", name: "tree.nwk", newick: NEWICK }, metaColumns: [], datasets: [], ...extra });
const err = (fn) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof RScriptError, String(e));
    return e;
  }
  assert.fail("no error");
};

test("the parser follows R precedence, pipes and newlines", () => {
  assert.equal(deparse(parseR("a + b * c")[0]), "a + b * c");
  const [s] = parseR("x <- -2^2");
  assert.equal(s.value.k, "unary");
  assert.equal(s.value.x.op, "^");
  const [p] = parseR("tree |>\n  f(a = 1) |>\n  g()");
  assert.equal(deparse(p), "g(f(tree, a = 1))");
  const [m] = parseR("tree %>% f(b) %>% g");
  assert.equal(deparse(m), "g(f(tree, b))");
  assert.equal(parseR("f(\n  1,\n  2\n)\ng()").length, 2);
  assert.equal(parseR("a = 1; b <- 2\n3 -> d").length, 3);
  assert.equal(deparse(parseR("ape::read.tree(text = 'x;')")[0]), 'ape::read.tree(text = "x;")');
  assert.equal(tokenize("`odd name` <- \"\\u4e2d\\t\"")[2].v, "中\t");
});

test("syntax errors report their position", () => {
  const e = err(() => parseR("f(a,\n  b"));
  assert.equal(e.code, "expected");
  assert.equal(e.pos.line, 2);
  assert.equal(err(() => parseR("x <- )")).code, "unexpected");
  assert.equal(err(() => parseR('"open')).code, "unterminatedString");
  assert.equal(err(() => parseR("x %>% f(.)")).code, "unsupportedSyntax");
  assert.equal(err(() => parseR("1 |> 2")).code, "pipeTarget");
});

test("hand-written scripts with variables, %>% and namespaces", () => {
  const code = `
library(taijitree)
tr <- ape::read.tree(text = "${NEWICK}")
hl <- ape::getMRCA(tr, c("a", "b"))
cols <- c(x = "#FF0000", y = "#0000FF")
p <- taijitree::taijitree(tr) %>%
  taijitree::add_circular_tree(show_all_tip = TRUE, linewidth = 0.4)
p = p |> add_highlight(hl, fill_color = "red", alpha = 0.3)
p <- add_tip_labels(p, fontsize = 4, color = "navy")
p
`;
  const r = readScript(code, ctx());
  assert.equal(r.tree, null);
  const c = r.config;
  assert.equal(c.layout, "circular");
  assert.equal(c.lineWidth, 0.4);
  assert.deepEqual(c.layers.map((l) => l.type), ["tree", "highlight", "tip_labels"]);
  assert.deepEqual(c.layers[1].params.node, ["a", "b"]);
  assert.equal(c.layers[1].params.fill, "red");
  assert.deepEqual(c.layers[1].params.fillRgba, [255, 0, 0, 255]);
  assert.equal(c.layers[2].params.color, "navy");
  assert.deepEqual(c.layers[2].params.colorRgba, [0, 0, 128, 255]);
});

test("the tree of the script: the workspace tree, an inline tree, or a missing file", () => {
  assert.equal(readScript("taijitree(tree) |> add_tree(show_all_tip = TRUE)", ctx()).tree, null);
  const other = "((p:1,q:1):1,r:1);";
  const r = readScript(`t2 <- ape::read.tree(text = "${other}")\ntaijitree(t2) |> add_tree(show_all_tip = TRUE)`, ctx());
  assert.equal(r.tree.text, other);
  const e = err(() => readScript('taijitree(ape::read.tree("elsewhere.nwk")) |> add_tree()', ctx()));
  assert.equal(e.code, "missingTree");
  assert.equal(e.detail.name, "elsewhere.nwk");
  assert.equal(readScript('taijitree(ape::read.tree("data/tree.nwk")) |> add_tree(show_all_tip = TRUE)', ctx()).tree, null);
});

test("tables: literals become new tables, files must be in the workspace", () => {
  const code = `
d <- data.frame(label = c("a", "b", "c"), v = c(1, NA, 3), check.names = FALSE)
taijitree(tree) |> add_extra_data(d, by = "label") |> add_tree(color = v, show_all_tip = TRUE)
`;
  const r = readScript(code, ctx());
  assert.equal(r.tables.length, 1);
  assert.deepEqual(r.tables[0].fields.table.columns[1].values, [1, null, 3]);
  assert.deepEqual(r.config.branch.colorBy, { data: r.tables[0].id, field: "v", palette: null, naColor: null });
  assert.deepEqual(r.joins, [{ id: r.tables[0].id, opts: { treeBy: "label", dataBy: "label", join: "left" } }]);
  const e = err(() => readScript('m <- readr::read_csv("meta.csv")\ntaijitree(tree) |> add_extra_data(m) |> add_tree()', ctx()));
  assert.equal(e.code, "missingData");
  assert.equal(e.detail.name, "meta.csv");
  const table = { nrow: 1, columns: [{ name: "label", type: "chr", values: ["a"] }, { name: "label2", type: "chr", values: ["A"] }] };
  const ok = readScript('m <- readr::read_csv("/home/me/meta.csv")\ntaijitree(tree) |> add_extra_data(m, by = "label") |> add_tree(show_all_tip = TRUE) |> add_annotation_text(label = label2)', ctx({ datasets: [{ id: "t1", name: "meta.csv", file: "meta.csv", table }] }));
  assert.deepEqual(ok.config.layers[1].params, { source: "field", field: "label2", data: "t1", scope: "all" });
});

test("node references: tips, MRCA, numbers and invalid nodes", () => {
  const r = readScript(
    `taijitree(tree) |> add_tree(collapse_nodes = c(9)) |>
       add_clade_label(begin = which(tree$tip.label == "c"), end = ape::getMRCA(tree, c("e", "f")), label = "L") |>
       add_link(begin = c(1, 2), end = c(5, 7)) |>
       adjust_clade_color(tips = list("a", c("c", "d")), color = "#123456")`,
    ctx()
  );
  assert.deepEqual(r.config.collapse.nodes, [["a", "d"]]);
  assert.deepEqual(r.config.layers[1].params.nodes, [["c", "c"], ["e", "f"]]);
  assert.deepEqual(r.config.layers[2].params.pairs, [[["a", "a"], ["e", "e"]], [["b", "b"], ["g", "g"]]]);
  assert.deepEqual(r.config.cladeColors.map((c) => c.ref), [["a", "a"], ["c", "d"]]);
  assert.equal(err(() => readScript("taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_highlight(node = 99)", ctx())).code, "missingNode");
  assert.equal(err(() => readScript('taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_highlight(node = ape::getMRCA(tree, c("a", "zz")))', ctx())).code, "missingNode");
});

test("scripts outside the static subset are refused with a position", () => {
  const cases = {
    "for (i in 1:3) x <- i": "unsupportedSyntax",
    "f <- function(x) x\ntaijitree(tree) |> add_tree()": "unsupportedSyntax",
    "if (TRUE) p <- 1": "unsupportedSyntax",
    "taijitree(tree) |> add_tree() |> add_highlight(node = sample(10, 1))": "unknownFunction",
    "taijitree(tree) |> add_tree(colour = 1)": "unsupportedArgument",
    "taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_tip_points(sizee = 2)": "unsupportedArgument",
    "taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_highlight(node = 9, fill_color = \"nocolour\")": "badColor",
    "taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_highlight(node = 8 + x)": "computedValue",
    "taijitree(tree) |> add_highlight(node = 9)": "noTree",
    "taijitree(tree) |> add_tree() |> add_tree()": "treeTwice",
    "x <- 1": "noPlot",
    "   ": "empty",
    "dplyr::mutate(tree)": "unknownFunction",
    "taijitree(tree) |> add_daylight_tree()": "unsupportedFunction",
    "taijitree(tree) |> add_tree(show_all_tip = TRUE) |> adjust_prune(node = 9)": "unsupportedFunction",
    "p <- taijitree(tree) |> add_tree(show_all_tip = TRUE)\np$plot": "unsupportedSyntax",
  };
  for (const [code, want] of Object.entries(cases)) {
    const e = err(() => readScript(code, ctx()));
    assert.equal(e.code, want, code);
  }
  const e = err(() => readScript("taijitree(tree) |>\n  add_tree() |>\n  add_tip_points(size = rnorm(1))", ctx()));
  assert.equal(e.pos.line, 3);
});

test("defaults of the R functions are those of Studio", () => {
  const r = readScript("taijitree(tree) |> add_rectangular_tree()", ctx());
  assert.equal(r.config.source.ladderize, true);
  assert.deepEqual(r.config.collapse.nodes, []);
  const below = readScript("taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_scale_grid() |> add_scale_grid(to_bottom = FALSE)", ctx());
  assert.deepEqual(below.config.layers.map((l) => l.type), ["scale_grid", "tree", "scale_grid"]);
});

test("R plot projects are checked before anything is built", async () => {
  const { validateProject, ProjectError } = await import("../src/project.js");
  const b64 = (T, xs) => Buffer.from(new T(xs).buffer).toString("base64");
  // ((1,2)4,3)5 in preorder: 5, 4, 1, 2, 3
  const plot = {
    tree: { n: 3, parent: b64(Int32Array, [-1, 0, 1, 1, 0]), branch: b64(Float32Array, [0, 1, 1, 1, 2]), id: b64(Int32Array, [4, 5, 1, 2, 3]), label: ["", "", "a", "b", "c"] },
    layout: "rectangular",
    collapse_nodes: [5],
    layers: [{ id: "r1", type: "tree" }, { id: "r2", type: "highlight", visible: true, params: { node: 5 } }],
  };
  const doc = { format: "taijitree-studio-project", version: 2, minReader: 2, kind: "r-plot", plot, issues: ["x"] };
  assert.deepEqual(validateProject(doc).issues, ["x"]);
  const bad = (p, code) => assert.throws(() => validateProject({ ...doc, plot: { ...plot, ...p } }), (e) => e instanceof ProjectError && e.code === code);
  bad({ collapse_nodes: [9] }, "missingReference");
  bad({ layers: [{ id: "r1", type: "tree" }, { id: "r2", type: "highlight", params: { node: 42 } }] }, "missingReference");
  bad({ layers: [{ id: "r2", type: "nope", params: {} }] }, "unknownLayer");
  bad({ layers: [{ id: "r2", type: "extra_heatmap", params: { data: "d9" } }] }, "missingReference");
  bad({ layout: "daylight" }, "badConfig");
  bad({ tree: { ...plot.tree, parent: b64(Int32Array, [-1, 0, 3, 1, 0]) } }, "badTree");
  bad({ tree: { ...plot.tree, id: b64(Int32Array, [4, 4, 1, 2, 3]) } }, "duplicateId");
});

test("adjust_collapse() and keep_collapse are read from a script", () => {
  const script = (body) => `tree <- ape::read.tree(text = "${NEWICK}")\n${body}`;
  const r = readScript(script(`taijitree(tree) |>\n  adjust_collapse(tips = list("Lineage A" = c("a", "b"), inner = c("a", "d"))) |>\n  remove_tip("g", keep_collapse = FALSE) |>\n  add_rectangular_tree()`), ctx());
  assert.deepEqual(r.config.collapse.clades.map((c) => [c.id, c.collapsed]), [["Lineage A", true], ["inner", true]]);
  assert.equal(r.config.source.reroots[0].keepCollapse, false);
  assert.equal(err(() => readScript(script(`taijitree(tree) |> adjust_collapse(map = "x.tsv") |> add_rectangular_tree()`), ctx())).code, "unsupportedArgument");
});

test("remove_clade(node =) of a tree from R keeps the node numbers and keep_collapse, and is written back as such", () => {
  const r = readScript("taijitree(x$tree) |>\n  remove_clade(node = 9, keep_collapse = FALSE) |>\n  adjust_reroot(node = 3) |>\n  add_rectangular_tree()", ctx({ source: { kind: "widget", expr: "x$tree" } }));
  assert.deepEqual(r.config.source.reroots, [{ remove: "clade", refs: [9], keepCollapse: false }, { ref: 3, branch: false, position: 0.5 }]);
  assert.match(generateR(r.config).code, /remove_clade\(node = 9, keep_collapse = FALSE\) \|>\n\s*adjust_reroot\(node = 3\)/);
  const tips = readScript(`tree <- ape::read.tree(text = "${NEWICK}")\ntaijitree(tree) |> remove_clade(tips = c("a", "b"), keep_collapse = FALSE) |> add_rectangular_tree()`, ctx());
  assert.match(generateR(tips.config).code, /remove_clade\(tips = c\("a", "b"\), keep_collapse = FALSE\)/);
});

test("add_extra_ridge(): every argument becomes the Studio parameter of the same meaning", () => {
  const code = `
d <- data.frame(label = c("a", "b", "c"), y = c(1, 2, 3), g = c("x", "y", "x"), check.names = FALSE)
taijitree(tree) |> add_tree(show_all_tip = TRUE) |>
  add_extra_ridge(value = y, data = d, scale = "area", bw = 0.4, adjust = 1.5, trim = FALSE, points = 64,
                  height = 1.4, side = "both", baseline = FALSE, draw_quantiles = c(0.25, 0.75), fill = g, color = g,
                  saturation = 0.8, gradient = "density", linewidth = 0.4, linetype = "dashed", alpha = 0.5,
                  placement = "track", track = 2, width = 0.4, gap = 0.1, limits = c(0, 4), axis = TRUE, grid = TRUE)
`;
  const l = readScript(code, ctx()).config.layers.find((x) => x.type === "extra_ridge");
  const p = l.params;
  assert.deepEqual(
    { value: p.value, scale: p.scale, bw: p.bw, adjust: p.adjust, trim: p.trim, points: p.points, height: p.height, side: p.side, baseline: p.baseline, drawQuantiles: p.drawQuantiles, fillField: p.fillField, colorField: p.colorField, saturation: p.saturation, gradient: p.gradient, linewidth: p.linewidth, linetype: p.linetype, alpha: p.alpha, placement: p.placement, track: p.track, width: p.width, gap: p.gap, limits: p.limits, axis: p.axis, grid: p.grid },
    { value: "y", scale: "area", bw: 0.4, adjust: 1.5, trim: false, points: 64, height: 1.4, side: "both", baseline: false, drawQuantiles: [0.25, 0.75], fillField: "g", colorField: "g", saturation: 0.8, gradient: "density", linewidth: 0.4, linetype: "dashed", alpha: 0.5, placement: "track", track: 2, width: 0.4, gap: 0.1, limits: [0, 4], axis: true, grid: true },
  );
  const pre = readScript(`d <- data.frame(label = "a", x = 1, k = 2, check.names = FALSE)\ntaijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_extra_ridge(data = d, stats = c(y = "x", density = "k"))`, ctx());
  assert.deepEqual(pre.config.layers.find((x) => x.type === "extra_ridge").params.stats, { y: "x", density: "k" });
});

test("point and label layers read data = as R draws it: a node list, its own kind, the other kind, or a refused filter", () => {
  const r = readScript(
    `taijitree(tree) |> add_tree(show_all_tip = TRUE) |>
       add_tip_points(data = filter_rows(node %in% c(1, 3))) |>
       add_node_labels(data = filter_rows(node %in% ape::getMRCA(tree, c("a", "b")))) |>
       add_tip_labels(data = filter_rows(isTip)) |>
       add_node_points(data = filter_rows(isTip)) |>
       add_tip_points(data = all_rows())`,
    ctx()
  );
  const [pts, labs, tipLabs, nodePts, allPts] = r.config.layers.slice(1).map((l) => l.params);
  assert.deepEqual(pts.nodes, [["a", "a"], ["c", "c"]]);
  assert.deepEqual(labs.nodes, [["a", "b"]]);
  assert.equal(tipLabs.nodes, undefined);
  assert.deepEqual(nodePts.nodes, []);
  assert.equal(allPts.nodes, undefined);
  assert.equal(err(() => readScript("taijitree(tree) |> add_tree(show_all_tip = TRUE) |> add_tip_points(data = filter_rows(dN > 1))", ctx())).code, "computedValue");
});
