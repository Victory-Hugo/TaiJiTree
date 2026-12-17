import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, treeFromPreorder } from "../src/model.js";
import { layoutY, FULL_HEIGHT } from "../src/layout.js";
import { getConfig, applyConfig } from "../src/config.js";
import { defaultLayers, makeLayer, treeLayer } from "../src/layers.js";
import { generateR, rString } from "../src/rcode.js";
import { tableFromText } from "../src/meta.js";
import { readScript } from "../src/rimport.js";
import { importedMeta } from "../src/treeimport.js";

const NEWICK = "(((a:1,b:1)x:1,(c:1,d:1)y:1)z:1,(e:1,f:1)w:1,g:2);";

function fakeApp(tree, source) {
  const app = {
    tree,
    source,
    layout: "rectangular",
    openAngle: 15,
    lineWidth: "auto",
    applyLineWidth(w) {
      this.lineWidth = w > 0 ? w : "auto";
    },
    wedgeMode: "max",
    layers: defaultLayers(),
    branchLine: { linetype: "solid", lineend: "round" },
    branchMode: { mode: "tree", value: null },
    theme: { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7 },
    figure: null,
    applyBranchLine(style) {
      this.branchLine = { linetype: "solid", lineend: "round", ...style };
    },
    applyBranchMode(mode, value) {
      this.branchMode = { mode, value };
    },
    font: { family: "sans", size: "auto", color: null, bold: false, italic: false },
    applyFont(font) {
      this.font = { family: "sans", size: "auto", color: null, bold: false, italic: false, ...font };
    },
    applyTheme(theme) {
      this.theme = { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7, ...theme };
    },
    applyPanel(panel) {
      this.figure = panel;
    },
    collapseHeight: FULL_HEIGHT,
    collapsed: new Uint8Array(tree.N),
    selected: 3,
    view: { cx: 9 },
    cladeColors: [],
    tipColors: [],
    wedgeStyles: new Map(),
    curvature: 0,
    rotations: () => [],
    setRotations() {},
    syncBranchColor() {},
    applyCollapse(mutate) {
      mutate();
      app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
    },
    extraData: new Map(),
    joins: new Map(),
    tableJoin(id) {
      return this.extraData.has(id) ? (this.joins.get(id) ?? null) : null;
    },
    metaOf(data) {
      return data == null ? this.meta : (this.tableJoin(data)?.meta ?? null);
    },
    columnOf(ref) {
      return this.metaOf(ref?.data)?.columns.get(ref?.field) ?? null;
    },
  };
  app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
  return app;
}

const internalByTips = (tree, first, last) => {
  for (let v = tree.n; v < tree.N; v++) {
    const lo = tree.tipLo[v];
    if (lo === first && lo + tree.tipCount[v] - 1 === last) return v;
  }
  throw new Error("no clade");
};

test("config excludes transient interaction state", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: "t.nwk", newick: NEWICK });
  const cfg = getConfig(app);
  assert.deepEqual(Object.keys(cfg).sort(), ["branch", "branchLength", "branchLine", "collapse", "font", "joins", "layers", "layout", "legend", "lineWidth", "openAngle", "orientation", "panel", "source", "theme", "themeExplicit", "timeTree", "version"]);
  assert.deepEqual(JSON.parse(JSON.stringify(cfg)), cfg);
});

test("nested collapses are reduced to the effective set", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: null, newick: NEWICK });
  const z = internalByTips(tree, 0, 3);
  const x = internalByTips(tree, 0, 1);
  app.collapsed[z] = 1;
  app.collapsed[x] = 1;
  app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
  assert.deepEqual(getConfig(app).collapse.nodes, [["a", "d"]]);
});

test("getConfig -> applyConfig -> getConfig is stable", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: null, newick: NEWICK });
  app.collapsed[internalByTips(tree, 0, 1)] = 1;
  app.collapsed[internalByTips(tree, 4, 5)] = 1;
  app.layout = "fan";
  app.wedgeMode = "mixed";
  app.collapseCentered = true;
  app.lineWidth = 0.8;
  app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
  const before = getConfig(app);
  const other = fakeApp(parseNewick(NEWICK), app.source);
  applyConfig(other, before);
  assert.equal(before.collapse.isosceles, true);
  assert.deepEqual(getConfig(other), before);
  assert.match(generateR(before).code, /add_fan_tree\(ladderize = FALSE, linewidth = 0\.8, collapse_nodes/);
});

test("widget configs use R node numbers", () => {
  const phylo = {
    parent: [-1, 0, 1, 1, 0],
    branch: [0, 1, 1, 1, 1],
    label: ["", "", "A", "B", "C"],
    id: [4, 5, 1, 2, 3],
  };
  const tree = treeFromPreorder(phylo);
  const app = fakeApp(tree, { kind: "widget" });
  applyConfig(app, { layout: "ape", collapse: { nodes: [5], shape: "max", height: FULL_HEIGHT } });
  const cfg = getConfig(app);
  assert.deepEqual(cfg.collapse.nodes, [5]);
  const { code } = generateR(cfg);
  assert.match(code, /collapse_nodes <- c\(\n {2}5\n\)/);
  assert.match(code, /add_ape_tree\(ladderize = FALSE, collapse_nodes = collapse_nodes\)/);
});

test("generateR maps layouts, defaults and unmappable settings", () => {
  const base = (over) => ({
    version: 1,
    source: { kind: "newick", name: "my \"tree\".nwk", newick: null },
    layout: "rectangular",
    collapse: { nodes: [], shape: "max", height: { rel: 1 } },
    ...over,
  });
  let r = generateR(base({}));
  assert.equal(
    r.code,
    'library(taijitree)\n\ntree <- ape::read.tree("my \\"tree\\".nwk")\n\ntaijitree(tree) |>\n  add_rectangular_tree(ladderize = FALSE, show_all_tip = TRUE)\n',
  );
  assert.deepEqual(r.notes, []);

  r = generateR(base({ layout: "circular", collapse: { nodes: [["a", "b"]], shape: "min", height: { rel: 0.5 } } }));
  assert.match(r.code, /ape::getMRCA\(tree, tips\)/);
  assert.match(r.code, /c\("a", "b"\)/);
  assert.match(r.code, /add_circular_tree\(ladderize = FALSE, collapse_nodes = collapse_nodes\)/);
  assert.doesNotMatch(r.code, /collapse_shape/);
  assert.deepEqual(r.notes, ["shape", "height"]);

  r = generateR(base({ collapse: { nodes: [["a", "b"]], shape: "mixed", height: { rel: 1 } } }));
  assert.match(r.code, /collapse_shape = "mixed"/);

  r = generateR(base({ source: { kind: "newick", name: null, newick: NEWICK } }));
  assert.match(r.code, /ape::read\.tree\(text = "\(\(\(a:1/);
});

test("rString escapes R string metacharacters", () => {
  assert.equal(rString('a"b\\c\nd'), '"a\\"b\\\\c\\nd"');
});

test("highlightR marks R tokens and escapes markup", async () => {
  const { highlightR } = await import("../src/rcode.js");
  const html = highlightR('# note\nx <- f("a<b", TRUE, 2)\n');
  assert.match(html, /<span class="tok-c"># note<\/span>/);
  assert.match(html, /<span class="tok-s">"a&lt;b"<\/span>/);
  assert.match(html, /<span class="tok-f">f<\/span>/);
  assert.match(html, /<span class="tok-k">TRUE<\/span>/);
  assert.match(html, /<span class="tok-n">2<\/span>/);
  assert.match(html, /<span class="tok-o">&lt;-<\/span>/);
});

test("renderCode rewrites only the changed lines and matches the full highlight", async () => {
  const { highlightR, renderCode } = await import("../src/rcode.js");
  let created = 0;
  class Line {
    remove() {
      this.parent.kids.splice(this.parent.kids.indexOf(this), 1);
    }
  }
  const el = {
    kids: [],
    get children() {
      return this.kids;
    },
    replaceChildren() {
      this.kids = [];
    },
    insertBefore(node, ref) {
      node.parent = this;
      this.kids.splice(ref ? this.kids.indexOf(ref) : this.kids.length, 0, node);
    },
  };
  globalThis.document = { createElement: () => (created++, new Line()) };
  const big = `  x = c(${Array.from({ length: 3000 }, (_, i) => i).join(", ")})`;
  const steps = [
    `library(taijitree)\n\ntree <- f("a")\n${big}\nplot(tree) |>\n  add_extra_heatmap(palette = "viridis")\n`,
    `library(taijitree)\n\ntree <- f("a")\n${big}\nplot(tree) |>\n  add_extra_heatmap(palette = "magma")\n`,
    `library(taijitree)\n\ntree <- f("a")\nextra <- g()\n${big}\nplot(tree) |>\n  add_extra_heatmap(palette = "magma")\n`,
    `library(taijitree)\n\ntree <- f("a")\n${big}\nplot(tree)\n`,
    `library(taijitree)`,
    "",
    `tree <- f("b")\n${big}\n`,
  ];
  const counts = [];
  for (const code of steps) {
    created = 0;
    renderCode(el, code);
    counts.push(created);
    const expected = (code.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((l) => (l.length > 10000 ? null : highlightR(l)));
    assert.equal(el.kids.length, expected.length);
    el.kids.forEach((k, i) => expected[i] != null && assert.equal(k.innerHTML, expected[i]));
  }
  // Edits on either side of the long data line (a palette, an inserted or removed line) never re-create it.
  assert.deepEqual(counts.slice(0, 4), [6, 1, 1, 1]);
  delete globalThis.document;
});

test("generateR carries tree expression, ladderize and open angle", () => {
  const cfg = {
    version: 1,
    source: { kind: "widget", expr: "x$tree", ladderize: true, right: true },
    layout: "fan",
    openAngle: 30,
    collapse: { nodes: [], shape: "max", height: { rel: 1 } },
  };
  const { code } = generateR(cfg);
  assert.doesNotMatch(code, /tree <-/);
  assert.match(code, /taijitree\(x\$tree\) \|>\n {2}add_fan_tree\(right = TRUE, open_angle = 30, show_all_tip = TRUE\)/);
  const plain = generateR({ ...cfg, source: { ...cfg.source, ladderize: false, right: false }, openAngle: 15 }).code;
  assert.match(plain, /add_fan_tree\(ladderize = FALSE, show_all_tip = TRUE\)/);
});

test("数据驱动颜色：配置往返、R 代码与图例设置", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: "t.nwk", newick: NEWICK });
  app.setBranchColor = function (c) {
    this.branchColor = c;
  };
  app.remap = () => {};
  app.extraData = new Map([["m", { id: "m", name: "meta.csv", file: "meta.csv", format: "csv", table: tableFromText("label,dN/dS\na,1\n", "meta.csv") }]]);
  app.joins.set("m", { opts: { treeBy: "label", dataBy: "label", join: "left" }, meta: { columns: new Map([["dN/dS", { kind: "num" }], ["group", { kind: "cat" }]]) } });
  app.branchSpec = { data: "m", field: "dN/dS", palette: "viridis", naColor: "#FF00FF" };
  app.legend = { position: "bottom", titles: { "dN/dS": "Rate", group: "Grp", unused: "X" }, hjust: 0, vjust: 0, titleStyle: null, hidden: [], shown: [], order: [], textSize: null, spacing: null };
  app.layers = [
    treeLayer(),
    makeLayer("tip_points", { mapped: true, colorBy: { data: "m", field: "group", palette: ["#111111", "#222222"], naColor: null } }),
    makeLayer("tip_labels", { color: "#336699", colorRgba: [51, 102, 153, 255] }),
  ];
  const cfg = JSON.parse(JSON.stringify(getConfig(app)));
  assert.deepEqual(cfg.branch.colorBy, app.branchSpec);
  assert.deepEqual(cfg.joins, [{ id: "m", name: "meta.csv", treeBy: "label", dataBy: "label", join: "left" }]);

  const { code } = generateR(cfg);
  assert.match(code, /add_extra_data\("meta\.csv", by = "label"\) \|>/);
  const keyed = { ...cfg, joins: [{ id: "m", name: "m.xlsx", treeBy: "label", dataBy: "sample id", join: "inner", sheet: "meta" }] };
  assert.match(generateR(keyed).code, /add_extra_data\("m\.xlsx", tree_by = "label", data_by = "sample id", join = "inner", sheet = "meta"\) \|>/);
  assert.match(generateR({ ...cfg, joins: [{ id: "m", name: "old.csv" }] }).code, /add_extra_data\("old\.csv"\) \|>/);
  assert.match(code, /add_rectangular_tree\(color = `dN\/dS`, palette = "viridis", na_color = "#FF00FF", ladderize = FALSE, show_all_tip = TRUE\)/);
  assert.equal(cfg.version, 5);
  assert.equal(cfg.branch.continuous, true);
  const solid = { ...cfg, branch: { ...cfg.branch, continuous: false } };
  assert.match(generateR(solid).code, /show_all_tip = TRUE, continuous = FALSE\)/);
  const v2 = { ...cfg, version: 2, branch: { ...cfg.branch, continuous: undefined } };
  assert.match(generateR(v2).code, /continuous = FALSE\)/);
  assert.match(code, /add_tip_points\(color = group, palette = c\("#111111", "#222222"\)\)/);
  assert.match(code, /add_tip_labels\(color = "#336699"\)/);
  assert.match(code, /adjust_legend_title\("Rate", field = "dN\/dS"\) \|>\n {2}adjust_legend_title\("Grp", field = "group"\) \|>\n {2}adjust_legend_position\("bottom"\)/);
  assert.doesNotMatch(code, /unused/);

  const other = fakeApp(parseNewick(NEWICK), app.source);
  other.setBranchColor = app.setBranchColor;
  other.remap = () => {};
  applyConfig(other, v2);
  assert.equal(other.branchSpec.continuous, false);
  applyConfig(other, solid);
  assert.equal(other.branchSpec.continuous, false);
  applyConfig(other, cfg);
  assert.deepEqual(other.branchSpec, { ...app.branchSpec, continuous: true });
  assert.deepEqual(other.legend, app.legend);
  assert.deepEqual(other.layers.find((l) => l.type === "tip_points").params.colorBy, app.layers.find((l) => l.type === "tip_points").params.colorBy);
  assert.deepEqual(JSON.parse(JSON.stringify(getConfig(other).layers)), cfg.layers);
});

test("固定分支颜色生成 color 参数，黑色保持默认", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: null, newick: NEWICK });
  app.setBranchColor = function (c) {
    this.branchColor = c;
  };
  app.branchColor = { static: [255, 0, 0, 255] };
  assert.match(generateR(getConfig(app)).code, /add_rectangular_tree\(color = "#FF0000", ladderize = FALSE/);
  app.branchColor = { static: [0, 0, 0, 255] };
  assert.doesNotMatch(generateR(getConfig(app)).code, /color = "#000000"/);
});

test("data tables are read from their files: absolute path, package data, exported edit, never expanded inline", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: "t.nwk", newick: NEWICK });
  const orig = tableFromText("node,score\n1,1\n2,2\n", "scores.csv");
  const ds = (extra = {}) => ({ id: "m", name: "scores.csv", file: "scores.csv", format: "csv", table: orig, ...extra });
  const use = (extra, table = orig) => {
    app.extraData = new Map([["m", ds({ ...extra, table })]]);
    app.joins.set("m", { opts: { treeBy: "node", dataBy: "node", join: "left" }, meta: { columns: new Map([["score", { kind: "num" }]]) } });
    app.branchSpec = { data: "m", field: "score", palette: null, naColor: null };
    return generateR(getConfig(app));
  };
  // no path known: the file name, relative to the working directory, with a note
  let { code, notes } = use({});
  assert.match(code, /add_extra_data\("scores.csv", by = "node"\)/);
  assert.deepEqual(notes, ["dataPath"]);
  // path set by the user
  ({ code, notes } = use({ path: "/data/project one/scores.csv" }));
  assert.match(code, /add_extra_data\("\/data\/project one\/scores.csv", by = "node"\)/);
  assert.deepEqual(notes, []);
  // edited: the exported CSV next to the original, still no data.frame()
  const rows = Array.from({ length: 50 }, (_, i) => i + 1);
  const edited = { ...orig, nrow: rows.length, columns: [{ name: "node", type: "num", values: rows }, { name: "score", type: "num", values: rows }], edited: true };
  ({ code, notes } = use({ path: "/data/project one/scores.csv" }, edited));
  assert.match(code, /add_extra_data\("\/data\/project one\/scores_edited.csv", by = "node"\)/);
  assert.doesNotMatch(code, /data.frame/);
  assert.deepEqual(notes, ["editedFiles"]);
  // package data
  ({ code, notes } = use({ builtin: "tip_metadata.csv" }));
  assert.match(code, /add_extra_data\(system.file\("extdata", "tip_metadata.csv", package = "taijitree"\), by = "node"\)/);
  assert.deepEqual(notes, []);
  // the joined table is also the data of a layer: read once, the object is reused
  app.extraData = new Map([["m", ds({ path: "/abs/m.csv" })]]);
  app.joins.set("m", { opts: { treeBy: "node", dataBy: "node", join: "left" }, meta: { columns: new Map([["score", { kind: "num" }]]) } });
  app.layers = [treeLayer(), makeLayer("extra_absolute_bar", { data: "m", treeBy: "label", dataBy: "node", value: "score" })];
  ({ code } = generateR(getConfig(app)));
  assert.equal((code.match(/read_csv/g) ?? []).length, 1);
  assert.match(code, /extra_data <- readr::read_csv\("\/abs\/m.csv", show_col_types = FALSE\)/);
  assert.match(code, /add_extra_data\(extra_data, by = "node"\)/);
  assert.match(code, /add_extra_absolute_bar\(value = score, data = extra_data/);
});

test("layer tables: one read per table, reader by file format, path, package data and edited CSV", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: "t.nwk", newick: NEWICK });
  const col = (name, values, type = "num") => ({ name, type, values });
  const table = (cols) => ({ nrow: 2, columns: cols });
  const ds = (id, extra) => ({ id, name: `${id}.csv`, file: `${id}.csv`, format: "csv", sheet: null, table: table([col("sample", ["a", "b"], "chr"), col("v", [1, 2])]), ...extra });
  app.extraData = new Map([
    ["c", ds("c", { path: "/abs/c.csv" })],
    ["t", ds("t", { format: "tsv", file: "t.tsv", path: "/abs/t.tsv" })],
    ["x", ds("x", { format: "xlsx", file: "x.xlsx", sheet: "S1", path: "/abs/x.xlsx" })],
    ["n", ds("n", { file: "n.csv" })],
    ["e", ds("e", { builtin: "compositional_data.csv", example: "compositional_data" })],
    ["m", ds("m", { path: "/abs/m.csv", edited: true, table: { ...table([col("sample", ["a", "b"], "chr"), col("v", [1, 2])]), edited: true } })],
  ]);
  const bar = (data) => makeLayer("extra_absolute_bar", { data, treeBy: "label", dataBy: "sample", value: "v" });
  app.layers = [treeLayer(), bar("c"), bar("c"), bar("t"), bar("x"), bar("n"), bar("e"), bar("m")].map((l, i) => (l.type === "extra_absolute_bar" ? { ...l, params: { ...l.params, track: i } } : l));
  const { code, notes } = generateR(getConfig(app));
  assert.equal((code.match(/readr::read_csv\("\/abs\/c.csv"/g) ?? []).length, 1, "a table shared by two layers is read once");
  assert.match(code, /extra_data <- readr::read_csv\("\/abs\/c.csv", show_col_types = FALSE\)/);
  assert.match(code, /extra_data_2 <- readr::read_tsv\("\/abs\/t.tsv", show_col_types = FALSE\)/);
  assert.match(code, /extra_data_3 <- readxl::read_excel\("\/abs\/x.xlsx", sheet = "S1"\)/);
  assert.match(code, /extra_data_4 <- readr::read_csv\("n.csv", show_col_types = FALSE\)/);
  assert.match(code, /extra_data_5 <- readr::read_csv\(system.file\("extdata", "compositional_data.csv", package = "taijitree"\), show_col_types = FALSE\)/);
  assert.match(code, /extra_data_6 <- readr::read_csv\("\/abs\/m_edited.csv", show_col_types = FALSE\)/);
  assert.doesNotMatch(code, /data.frame/);
  assert.equal((code.match(/add_extra_absolute_bar\(/g) ?? []).length, 7);
  assert.deepEqual([...notes].sort(), ["dataPath", "editedFiles"]);
});

test("legend settings: hide, order and style reach the R code and survive a configuration round trip", async () => {
  const { arrangeLegends, layoutLegends } = await import("../src/legend.js");
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: "t.nwk", newick: NEWICK });
  app.meta = { name: "meta.csv", key: "label", mode: "label", join: "left", columns: new Map([["dN/dS", { kind: "num" }], ["group", { kind: "cat" }], ["host", { kind: "cat" }]]) };
  app.branchSpec = { field: "dN/dS", palette: null, naColor: null };
  app.layers = [
    treeLayer(),
    makeLayer("tip_points", { mapped: true, colorBy: { field: "group", palette: null, naColor: null } }),
    makeLayer("node_points", { mapped: true, colorBy: { field: "host", palette: null, naColor: null } }),
  ];
  app.legend = { position: "right", titles: { group: "Clade" }, hjust: 0, vjust: 0, titleStyle: null, hidden: ["host"], shown: [], order: ["group", "dN/dS"], textSize: 8, spacing: 6 };
  const { code } = generateR(getConfig(app));
  assert.match(code, /adjust_legend_guide\("host", show = FALSE\) \|>\n {2}adjust_legend_guide\("group", order = 1\) \|>\n {2}adjust_legend_guide\("dN\/dS", order = 2\) \|>\n {2}adjust_legend_title\("Clade", field = "group"\)/);
  assert.match(code, /adjust_legend_style\(text_size = 8, spacing = 6\)/);
  // defaults write nothing
  app.legend = { position: "right", titles: {}, hjust: 0, vjust: 0, titleStyle: null, hidden: [], shown: [], order: [], textSize: null, spacing: null };
  assert.doesNotMatch(generateR(getConfig(app)).code, /adjust_legend/);
  // round trip
  app.legend = { position: "right", titles: {}, hjust: 0, vjust: 0, titleStyle: null, hidden: ["host"], shown: [], order: ["group"], textSize: 9, spacing: 0 };
  const other = fakeApp(parseNewick(NEWICK), app.source);
  other.remap = () => {};
  applyConfig(other, JSON.parse(JSON.stringify(getConfig(app))));
  assert.deepEqual(other.legend, app.legend);

  // the drawing follows: order, hidden legends are skipped, text size and spacing change the layout
  const all = [{ field: "a", title: "A", kind: "discrete", items: [{ label: "x", rgba: [0, 0, 0, 255] }] }, { field: "b", title: "B", kind: "discrete", items: [{ label: "y", rgba: [0, 0, 0, 255] }] }, { field: "c", title: "C", kind: "discrete", items: [{ label: "z", rgba: [0, 0, 0, 255] }] }];
  const arranged = arrangeLegends(all, { order: ["c", "a"], hidden: ["a"] });
  assert.deepEqual(arranged.map((l) => [l.field, l.hidden]), [["c", false], ["a", true], ["b", false]]);
  const measure = (s, px) => s.length * px * 0.5;
  const titles = (opts) => layoutLegends(arranged, { position: "right", ...opts }, 800, 600, measure).texts.filter((t) => t.bold).map((t) => t.s);
  assert.deepEqual(titles({}), ["C", "B"]);
  const tight = layoutLegends(arranged, { position: "right", spacing: 0 }, 800, 600, measure).box.h;
  const loose = layoutLegends(arranged, { position: "right", spacing: 20 }, 800, 600, measure).box.h;
  assert.ok(loose > tight + 20);
  const small = layoutLegends(arranged, { position: "right", textSize: 6 }, 800, 600, measure).texts.find((t) => t.s === "z").size;
  const big = layoutLegends(arranged, { position: "right", textSize: 12 }, 800, 600, measure).texts.find((t) => t.s === "z").size;
  assert.ok(big > small);
  assert.equal(layoutLegends(arranged.map((l) => ({ ...l, hidden: true })), { position: "right" }, 800, 600, measure), null);
});

test("legends of many categories: hidden by default in the R code, a hand setting survives config and code round trips", async () => {
  const { arrangeLegends } = await import("../src/legend.js");
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: "t.nwk", newick: NEWICK });
  app.meta = { name: "meta.csv", key: "label", mode: "label", join: "left", columns: new Map([["group", { kind: "cat" }], ["host", { kind: "cat" }], ["site", { kind: "cat" }]]) };
  app.layers = [
    treeLayer(),
    makeLayer("tip_points", { mapped: true, colorBy: { field: "group", palette: null, naColor: null } }),
    makeLayer("node_points", { mapped: true, colorBy: { field: "host", palette: null, naColor: null } }),
    makeLayer("tip_labels", { mapped: true, colorBy: { field: "site", palette: null, naColor: null } }),
  ];
  const discrete = (field, n) => ({ field, title: field, kind: "discrete", items: Array.from({ length: n }, (_, i) => ({ label: String(i), rgba: [0, 0, 0, 255] })) });
  const raw = [discrete("group", 50), discrete("host", 51), discrete("site", 500)];
  app.legend = { position: "right", titles: {}, hjust: 0, vjust: 0, titleStyle: null, hidden: [], shown: ["site"], order: [], textSize: null, spacing: null };
  app.legends = arrangeLegends(raw, app.legend);
  const cfg = JSON.parse(JSON.stringify(getConfig(app)));
  assert.deepEqual(cfg.legend.crowded, ["host", "site"]);
  const { code } = generateR(cfg);
  assert.match(code, /adjust_legend_guide\("host", show = FALSE\)/);
  assert.match(code, /adjust_legend_guide\("site"\)/);
  assert.doesNotMatch(code, /adjust_legend_guide\("group"/);
  // project / configuration: the hand setting comes back, the derived list is not taken as one
  const other = fakeApp(parseNewick(NEWICK), app.source);
  other.remap = () => {};
  applyConfig(other, cfg);
  assert.deepEqual([other.legend.hidden, other.legend.shown, other.legend.crowded], [[], ["site"], undefined]);
  assert.deepEqual(arrangeLegends(raw, other.legend).map((l) => l.hidden), [false, true, false]);
  // the R code read back: the shown legend stays on, the one hidden for its size is now hidden by hand
  const back = readScript(code, { tree, source: app.source, metaColumns: [...app.meta.columns.keys()], datasets: [] }).config.legend;
  assert.deepEqual([back.hidden, back.shown], [["host"], ["site"]]);
});

test("多数据表映射：每个引用写出所属表的 add_extra_data()，冲突列按 R 的后缀改名", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: "t.nwk", newick: NEWICK });
  app.setBranchColor = function (c) {
    this.branchColor = c;
  };
  app.remap = () => {};
  const csv = (name, text, path) => ({ id: name, name: `${name}.csv`, file: `${name}.csv`, format: "csv", path, table: tableFromText(text, `${name}.csv`) });
  app.extraData = new Map([
    ["a", csv("a", "label,group,score\na,x,1\n", "/d/a.csv")],
    ["b", csv("b", "label,group,label2\na,y,q\n", "/d/b.csv")],
    ["c", csv("c", "id,group,x\na,z,1\n", "/d/c.csv")],
    ["unused", csv("unused", "label,k\na,1\n", "/d/u.csv")],
  ]);
  const meta = (names) => ({ columns: new Map(names.map((n) => [n, { kind: "cat" }])) });
  app.joins.set("a", { opts: { treeBy: "label", dataBy: "label", join: "left" }, meta: meta(["group", "score"]) });
  app.joins.set("b", { opts: { treeBy: "label", dataBy: "label", join: "left" }, meta: meta(["group", "label2"]) });
  app.joins.set("c", { opts: { treeBy: "label", dataBy: "id", join: "left" }, meta: meta(["group", "x.extra"]) });
  app.joins.set("unused", { opts: { treeBy: "label", dataBy: "label", join: "left" }, meta: meta(["k"]) });
  app.branchSpec = { data: "a", field: "group", palette: null, naColor: null };
  app.layers = [
    treeLayer(),
    makeLayer("tip_points", { mapped: true, colorBy: { data: "b", field: "group", palette: null, naColor: null } }),
    makeLayer("annotation_text", { scope: "tips", source: "field", data: "c", field: "x.extra", mapped: true, colorBy: { data: "c", field: "group", palette: null, naColor: null } }),
  ];
  app.legend = { position: "right", titles: {}, hjust: 0, vjust: 0, titleStyle: null, hidden: [], shown: [], order: [], textSize: null, spacing: null };
  const cfg = JSON.parse(JSON.stringify(getConfig(app)));
  assert.deepEqual(cfg.joins.map((j) => j.id), ["a", "b", "c"], "只写出被引用的表，按表顺序");
  assert.equal(cfg.joins[0].fields, undefined);
  assert.deepEqual(cfg.joins[1].fields, { group: "group.extra" });
  // c: group and group.extra both exist, so a numeric suffix is added; x collides with a tree layout column
  assert.equal(cfg.joins[2].suffix, ".extra2");
  assert.deepEqual(cfg.joins[2].fields, { group: "group.extra2", "x.extra": "x.extra2" });
  const { code, notes } = generateR(cfg);
  assert.match(code, /add_extra_data\("\/d\/a.csv", by = "label"\) \|>\n {2}add_extra_data\("\/d\/b.csv", by = "label"\) \|>\n {2}add_extra_data\("\/d\/c.csv", tree_by = "label", data_by = "id", suffix = c\(".tree", ".extra2"\)\) \|>/);
  assert.doesNotMatch(code, /u\.csv/);
  assert.match(code, /add_rectangular_tree\(color = group,/);
  assert.match(code, /add_tip_points\(color = group.extra\)/);
  assert.match(code, /add_annotation_text\(label = x.extra2, data = filter_rows\(isTip\), color = group.extra2\)/);
  // A renamed column keeps its legend title from Studio
  assert.match(code, /adjust_legend_title\("group", field = "group.extra"\)/);
  assert.deepEqual(notes, []);

  // A removed table: the mapping is left out of the R code with a notice, and no other table is substituted
  app.extraData.delete("b");
  const gone = generateR(JSON.parse(JSON.stringify(getConfig(app))));
  assert.match(gone.code, /add_tip_points\(\)/);
  assert.ok(gone.notes.includes("mapping"));
  assert.doesNotMatch(gone.code, /b\.csv/);

  // Round trip: each reference keeps its own table
  const other = fakeApp(parseNewick(NEWICK), app.source);
  other.setBranchColor = app.setBranchColor;
  other.remap = () => {};
  applyConfig(other, cfg);
  assert.deepEqual(other.branchSpec, { ...app.branchSpec, continuous: true });
  assert.deepEqual(other.layers.find((l) => l.type === "tip_points").params.colorBy.data, "b");
  assert.equal(other.layers.find((l) => l.type === "annotation_text").params.data, "c");
});

test("版本 4 配置迁移：唯一连接表成为全部字段引用的数据来源", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree, { kind: "newick", name: "t.nwk", newick: NEWICK });
  app.setBranchColor = function (c) {
    this.branchColor = c;
  };
  app.remap = () => {};
  app.extraData = new Map([["m", { id: "m", name: "meta.csv", file: "meta.csv", format: "csv", table: tableFromText("label,group\na,x\n", "meta.csv") }]]);
  const old = {
    ...JSON.parse(JSON.stringify(getConfig(app))),
    version: 4,
    joins: undefined,
    data: { id: "m", name: "meta.csv", treeBy: "label", dataBy: "label", join: "left" },
    branch: { colorBy: { field: "group", palette: null, naColor: null }, numeric: false, continuous: true, color: null },
    layers: [{ id: "tree", type: "tree" }, { id: "L90", type: "tip_points", visible: true, params: { size: "auto", shape: 16, mapped: true, colorBy: { field: "group", palette: null, naColor: null } } }, { id: "L91", type: "extra_heatmap", visible: true, params: makeLayer("extra_heatmap", { columns: ["group"] }).params }],
    wedgeColors: [],
  };
  applyConfig(app, old);
  assert.equal(app.branchSpec.data, "m");
  assert.equal(app.layers.find((l) => l.id === "L90").params.colorBy.data, "m");
  const heat = app.layers.find((l) => l.id === "L91").params;
  assert.deepEqual([heat.data, heat.treeBy, heat.dataBy], ["m", "label", "label"]);
  assert.deepEqual(app.extraData.get("m").joinOpts, { treeBy: "label", dataBy: "label", join: "left" });
  // R code: the old configuration still links the table, and outer layers keep reading the linked tree data
  const { code } = generateR(old);
  assert.match(code, /add_extra_data\("meta.csv", by = "label"\) \|>/);
  assert.match(code, /add_rectangular_tree\(color = group,/);
  assert.match(code, /add_extra_heatmap\(columns = "group"/);
  assert.doesNotMatch(code, /add_extra_heatmap\(data =/);
});

test("node annotation text: configuration, R code and imported script keep the format", () => {
  const nwk = "((a:1,b:1)[&height_95%_HPD={1,2},posterior=0.5]:1,c:1);";
  const tree = parseNewick(nwk);
  const source = { kind: "newick", name: "t.nwk", newick: nwk };
  const app = fakeApp(tree, source);
  app.meta = importedMeta(tree);
  const text = (params) => makeLayer("annotation_text", { scope: "internal", source: "annotation", ...params });
  const callOf = (layer) => {
    app.layers = [treeLayer(), layer];
    const { code } = generateR(JSON.parse(JSON.stringify(getConfig(app))));
    return { code, call: code.match(/add_annotation_text\(.*\)/)[0] };
  };
  const plain = callOf(text({ annotation: "height_95%_HPD" }));
  assert.equal(plain.call, 'add_annotation_text(label = height_0.95_HPD, data = filter_rows(!isTip), digits = 2)');
  const custom = callOf(text({ annotation: "posterior", digits: 0, left: "(", right: ")", sep: "" }));
  assert.equal(custom.call, 'add_annotation_text(label = posterior, data = filter_rows(!isTip), digits = 0, left = "(", right = ")", sep = "")');
  app.layers = [treeLayer(), text({ annotation: null })];
  assert.doesNotMatch(generateR(JSON.parse(JSON.stringify(getConfig(app)))).code, /add_annotation_text/);

  const ctx = { tree, source, metaColumns: [...app.meta.columns.keys()], datasets: [] };
  const back = readScript(custom.code, ctx).config.layers.find((l) => l.type === "annotation_text").params;
  assert.deepEqual([back.source, back.annotation, back.digits, back.left, back.right, back.sep, back.scope], ["annotation", "posterior", 0, "(", ")", "", "internal"]);
  const hpd = readScript(plain.code, ctx).config.layers.find((l) => l.type === "annotation_text").params;
  assert.deepEqual([hpd.source, hpd.annotation, hpd.digits], ["annotation", "height_95%_HPD", 2]);
});
