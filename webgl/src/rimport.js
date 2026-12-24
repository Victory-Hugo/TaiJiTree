// R script -> Studio configuration. The script is read with rscript.js and evaluated statically; every TaiJiTree call
// is mapped back to the configuration that generateR() writes it from (rcode.js), so a script exported by Studio comes
// back as the same figure. The result is applied with applyConfig(), the path of saved configurations and projects.

import { RScriptError, parseR, deparse } from "./rscript.js";
import { R_FORMALS } from "./rformals.js";
import { rColorHex, rColorRgba } from "./rcolors.js";
import { CONFIG_VERSION, nodeResolver, applyConfig } from "./config.js";
import { FULL_HEIGHT } from "./layout.js";
import { WEDGE_DEFAULT } from "./renderer.js";
import { THEME_DEFAULT } from "./theme.js";
import { FONT_DEFAULT } from "./fonts.js";
import { isAnnotationName, rAnnotationName } from "./annotation.js";
import { ORIENT_DEFAULT } from "./orient.js";
import { joinNames, TREE_COLUMNS } from "./meta.js";
import { SHAPES } from "./styles.js";
import { LINK_LINETYPES } from "./figure.js";
import { isLevelPalette } from "./colormap.js";
import { idOf, labelOf } from "./model.js";
import { parseTree } from "./treeimport.js";
import { tableFromText } from "./meta.js";
import { presetOf } from "./canvas.js";

const fail = (code, detail, pos) => {
  throw new RScriptError(code, detail, pos ?? null);
};

export const LAYOUT_OF = {
  add_rectangular_tree: "rectangular",
  add_tree: "rectangular",
  add_fan_tree: "fan",
  add_circular_tree: "circular",
  add_ape_tree: "ape",
  add_radial_tree: "radial",
  add_inward_circular_tree: "inward_circular",
  add_slanted_tree: "slanted",
  add_dendrogram_tree: "dendrogram",
};

// ---- Values ----
// Atomic vectors { t: "vec", mode: "num" | "chr" | "lgl" | "null", v, names }, lists { t: "list", items }, and the
// objects of a TaiJiTree script: trees, tables, node references, plots and unevaluated row filters.

const vec = (mode, v, names = null) => ({ t: "vec", mode, v, names });
const NULLV = vec("null", []);
const isNull = (x) => x?.t === "vec" && x.mode === "null";
const RANK = { null: 0, lgl: 1, num: 2, chr: 3 };

function combine(values, pos) {
  if (values.some((x) => x.t === "node")) {
    const refs = [];
    for (const x of values) {
      if (x.t === "node") refs.push(...x.refs);
      else if (x.t === "vec" && x.mode === "num") refs.push(...x.v.map((n) => ({ num: n })));
      else if (!isNull(x)) fail("badValue", { what: "c()" }, pos);
    }
    return { t: "node", refs };
  }
  if (values.some((x) => x.t !== "vec")) {
    if (values.every((x) => x.t === "vec" || x.t === "list")) return { t: "list", items: values.flatMap((x) => (x.t === "list" ? x.items : x.v.map((v, i) => ({ name: x.names?.[i] ?? null, value: vec(x.mode, [v]) })))) };
    fail("badValue", { what: "c()" }, pos);
  }
  const mode = values.reduce((m, x) => (RANK[x.mode] > RANK[m] ? x.mode : m), "null");
  const v = [];
  const names = [];
  let named = false;
  for (const x of values) {
    for (let i = 0; i < x.v.length; i++) {
      const e = x.v[i];
      v.push(e == null ? null : mode === "chr" ? (typeof e === "boolean" ? (e ? "TRUE" : "FALSE") : String(e)) : mode === "num" ? Number(e) : e);
      names.push(x.names?.[i] ?? "");
      if (x.names?.[i]) named = true;
    }
  }
  return vec(mode, v, named ? names : null);
}

const describe = (x) => (x.t === "vec" ? x.mode : x.t);

function scalar(x, mode, what, pos) {
  if (x?.t !== "vec" || x.v.length !== 1 || (mode && x.mode !== mode && !(mode === "num" && x.mode === "lgl" && x.v[0] == null))) fail("badArgument", { arg: what, expected: mode ?? "value", found: x ? describe(x) : "missing" }, pos);
  return x.v[0];
}
const str = (x, what, pos) => scalar(x, "chr", what, pos);
const num = (x, what, pos) => scalar(x, "num", what, pos);
const bool = (x, what, pos) => scalar(x, "lgl", what, pos);
function strs(x, what, pos) {
  if (x?.t !== "vec" || !(x.mode === "chr" || x.mode === "null")) fail("badArgument", { arg: what, expected: "chr", found: x ? describe(x) : "missing" }, pos);
  return x.v;
}
function nums(x, what, pos) {
  if (x?.t !== "vec" || !(x.mode === "num" || x.mode === "null")) fail("badArgument", { arg: what, expected: "num", found: x ? describe(x) : "missing" }, pos);
  return x.v;
}

// ---- Evaluation ----

const ROW_FUNCTIONS = new Set(["filter_rows", "all_rows"]);
const IDENTITY = new Set(["invisible", "suppressMessages", "suppressWarnings", "print", "plot", "I", "force"]);
const IGNORED = new Set(["library", "require", "requireNamespace", "set.seed", "options"]);

function fnName(node) {
  if (node.k === "sym") return { pkg: null, name: node.name };
  if (node.k === "ns") return { pkg: node.pkg, name: node.name };
  return null;
}

// Arguments matched as R matches them: exact names first, then the others by position; names after `...` are only
// matched by name, and `...` collects what is left.
function matchArgs(fn, formals, args, pos) {
  const out = {};
  const dots = [];
  const free = formals.filter((f) => f !== "...");
  const used = new Set();
  for (const a of args) {
    if (a.name == null) continue;
    if (free.includes(a.name)) {
      if (used.has(a.name)) fail("duplicateArgument", { fn, arg: a.name }, a.pos);
      used.add(a.name);
      out[a.name] = a;
    } else if (formals.includes("...")) dots.push(a);
    else fail("unknownArgument", { fn, arg: a.name }, a.pos);
  }
  const positional = formals.slice(0, formals.includes("...") ? formals.indexOf("...") : formals.length).filter((f) => !used.has(f));
  for (const a of args) {
    if (a.name != null) continue;
    const f = positional.shift();
    if (f) out[f] = a;
    else if (formals.includes("...")) dots.push(a);
    else fail("tooManyArguments", { fn }, a.pos ?? pos);
  }
  return { args: out, dots };
}

const BUILTIN_FORMALS = {
  "read.tree": ["file", "text", "tree.names", "skip", "comment.char", "keep.multi", "..."],
  "system.file": ["...", "package", "lib.loc", "mustWork"],
  read_csv: ["file", "..."],
  read_tsv: ["file", "..."],
  "read.csv": ["file", "header", "sep", "..."],
  "read.delim": ["file", "header", "sep", "..."],
  read_excel: ["path", "sheet", "..."],
  getMRCA: ["phy", "tip"],
  which: ["x", "arr.ind", "useNames"],
  vapply: ["X", "FUN", "FUN.VALUE", "...", "USE.NAMES"],
  sapply: ["X", "FUN", "...", "simplify", "USE.NAMES"],
  factor: ["x", "levels", "labels", "exclude", "ordered", "nmax"],
  element_text: ["family", "face", "colour", "size", "hjust", "vjust", "angle", "lineheight", "color", "margin", "debug", "inherit.blank", "..."],
  element_rect: ["fill", "colour", "linewidth", "linetype", "color", "inherit.blank", "size", "..."],
};

class Evaluator {
  constructor(ctx) {
    this.ctx = ctx;
    this.env = new Map();
    this.plots = [];
  }

  // The last plot or figure the statements create.
  run(statements) {
    let last = null;
    for (const s of statements) {
      const value = this.eval(s);
      if (value?.t === "plot" || value?.t === "figure") last = value;
    }
    return last;
  }

  eval(node) {
    switch (node.k) {
      case "num":
        return vec("num", [node.v]);
      case "str":
        return vec("chr", [node.v]);
      case "lgl":
        return vec("lgl", [node.v]);
      case "null":
        return NULLV;
      case "na":
        return vec("lgl", [null]);
      case "paren":
        return this.eval(node.x);
      case "sym":
        return this.env.has(node.name) ? this.env.get(node.name) : { t: "unbound", name: node.name, pos: node.pos };
      case "unary":
        return this.unary(node);
      case "binary":
        return this.binary(node);
      case "assign": {
        const target = node.target;
        if (!(target.k === "sym" || target.k === "str")) fail("unsupportedSyntax", { what: `${deparse(target)} <-` }, node.pos);
        const value = this.eval(node.value);
        if (value?.t === "unbound") fail("unknownObject", { name: value.name }, value.pos);
        this.env.set(target.k === "sym" ? target.name : target.v, value);
        return value;
      }
      case "dollar":
        return this.dollar(node);
      case "call":
        return this.call(node);
      case "function":
        fail("unsupportedSyntax", { what: "function" }, node.pos);
      // falls through
      case "if":
      case "for":
      case "while":
      case "repeat":
        fail("unsupportedSyntax", { what: node.k }, node.pos);
      // falls through
      case "block":
        fail("unsupportedSyntax", { what: "{ }" }, node.pos);
      // falls through
      case "index":
        fail("unsupportedSyntax", { what: node.double ? "[[ ]]" : "[ ]" }, node.pos);
      // falls through
      default:
        fail("unsupportedSyntax", { what: node.k }, node.pos);
    }
  }

  unary(node) {
    const x = this.eval(node.x);
    if (node.op === "-" || node.op === "+") {
      if (x.t !== "vec" || x.mode !== "num") fail("unsupportedSyntax", { what: `${node.op}${deparse(node.x)}` }, node.pos);
      return node.op === "-" ? vec("num", x.v.map((v) => (v == null ? null : -v)), x.names) : x;
    }
    if (x.t === "vec" && x.mode === "lgl") return vec("lgl", x.v.map((v) => (v == null ? null : !v)));
    fail("unsupportedSyntax", { what: deparse(node) }, node.pos);
  }

  binary(node) {
    const ARITH = { "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, "^": (a, b) => a ** b };
    if (node.op in ARITH || node.op === ":") {
      const a = this.eval(node.l);
      const b = this.eval(node.r);
      if (a.t === "vec" && b.t === "vec" && a.mode === "num" && b.mode === "num" && a.v.length === 1 && b.v.length === 1) {
        if (node.op === ":") {
          const [lo, hi] = [a.v[0], b.v[0]];
          if (Math.abs(hi - lo) > 1e6) fail("unsupportedValue", { text: deparse(node) }, node.pos);
          const out = [];
          for (let v = lo; lo <= hi ? v <= hi : v >= hi; v += lo <= hi ? 1 : -1) out.push(v);
          return vec("num", out);
        }
        return vec("num", [ARITH[node.op](a.v[0], b.v[0])]);
      }
    }
    fail("computedValue", { what: deparse(node) }, node.pos);
  }

  dollar(node) {
    const x = this.eval(node.x);
    const text = deparse(node);
    if (x.t === "plot") {
      if (node.name === "tree") return { t: "tree", src: { plot: true }, plot: x, expr: text };
      if (node.name === "node_data") return { t: "table", src: { expr: text } };
    }
    if (x.t === "tree" && node.name === "tip.label") return { t: "tiplabels", tree: x };
    if (x.t === "unbound") {
      if (node.name === "tip.label") return { t: "tiplabels", tree: { t: "tree", src: { expr: x.name } } };
      return { t: "external", expr: text, pos: node.pos };
    }
    if (x.t === "external") return { t: "external", expr: text, pos: node.pos };
    fail("unsupportedSyntax", { what: text }, node.pos);
  }

  call(node) {
    const id = fnName(node.fn);
    if (!id) fail("unsupportedSyntax", { what: deparse(node.fn) }, node.pos);
    const { pkg, name } = id;
    if (pkg && !["taijitree", "TaiJiTree", "ape", "readr", "utils", "readxl", "ggplot2", "base", "grDevices"].includes(pkg)) fail("unknownFunction", { name: `${pkg}::${name}` }, node.pos);
    if (pkg === "taijitree" || pkg === "TaiJiTree" || (!pkg && R_FORMALS[name])) return this.taijitree(name, node);
    if (IGNORED.has(name)) return NULLV;
    // local({ ... }): the block is evaluated in its own environment that sees the objects defined before it.
    if (name === "local") {
      const block = node.args[0]?.value;
      if (node.args.length !== 1 || block?.k !== "block") fail("unsupportedSyntax", { what: "local()" }, node.pos);
      const inner = new Evaluator(this.ctx);
      inner.env = new Map(this.env);
      let value = NULLV;
      for (const st of block.body) value = inner.eval(st);
      return value;
    }
    if (IDENTITY.has(name)) {
      if (node.args.length < 1) fail("badArgument", { arg: name }, node.pos);
      return this.eval(node.args[0].value);
    }
    const formals = BUILTIN_FORMALS[name];
    const m = formals ? matchArgs(name, formals, node.args, node.pos) : null;
    const arg = (k) => (m.args[k]?.value ? this.eval(m.args[k].value) : undefined);
    switch (name) {
      case "c":
        return combine(node.args.map((a) => this.named(a)), node.pos);
      case "list":
        return { t: "list", items: node.args.map((a) => ({ name: a.name, value: this.eval(a.value) })) };
      case "data.frame":
        return this.dataFrame(node);
      case "factor": {
        const x = arg("x");
        const levels = m.args.levels ? strs(arg("levels"), "levels", node.pos) : null;
        return { ...x, levels: levels ?? [...new Set(x.v.filter((v) => v != null).map(String))].sort() };
      }
      case "read.tree": {
        if (m.args.text) return { t: "tree", src: { text: str(arg("text"), "text", node.pos) } };
        const file = arg("file");
        if (file?.t === "path") return { t: "tree", src: file.src };
        return { t: "tree", src: { file: str(file, "file", node.pos) } };
      }
      case "system.file": {
        const parts = m.dots.filter((a) => a.name == null).map((a) => str(this.eval(a.value), "...", a.pos));
        const pkgName = m.args.package ? str(arg("package"), "package", node.pos) : null;
        if (!["taijitree", "TaiJiTree"].includes(pkgName) || parts.length !== 2 || parts[0] !== "extdata") fail("unsupportedValue", { text: deparse(node) }, node.pos);
        return { t: "path", src: { builtin: parts[1] } };
      }
      case "read_csv":
      case "read_tsv":
      case "read.csv":
      case "read.delim":
      case "read_excel": {
        const file = arg(name === "read_excel" ? "path" : "file");
        const src = file?.t === "path" ? file.src : { file: str(file, "file", node.pos) };
        const sheet = name === "read_excel" && m.args.sheet ? str(arg("sheet"), "sheet", node.pos) : null;
        return { t: "table", src: { ...src, ...(sheet ? { sheet } : {}) }, pos: node.pos };
      }
      case "which":
        return this.which(m.args.x?.value, node);
      case "getMRCA": {
        const tips = strs(arg("tip"), "tip", node.pos);
        return { t: "node", refs: [{ tips }] };
      }
      case "vapply":
      case "sapply":
        return this.mrcaMap(m, node);
      case "element_text":
      case "element_rect":
        return { t: "element", kind: name, node };
      default:
        if (ROW_FUNCTIONS.has(name)) return { t: "rows", node };
        fail("unknownFunction", { name: pkg ? `${pkg}::${name}` : name }, node.pos);
    }
  }

  named(a) {
    const value = this.eval(a.value);
    if (a.name == null) return value;
    if (value.t !== "vec" || value.v.length !== 1) fail("badValue", { what: "c()" }, a.pos);
    return { ...value, names: [a.name] };
  }

  dataFrame(node) {
    const columns = [];
    for (const a of node.args) {
      if (a.name === "check.names" || a.name === "stringsAsFactors") continue;
      if (a.name == null) fail("badArgument", { arg: "data.frame()" }, a.pos);
      const x = this.eval(a.value);
      if (x.t !== "vec") fail("badArgument", { arg: a.name, expected: "vector", found: describe(x) }, a.pos);
      const type = x.mode === "num" ? "num" : x.mode === "lgl" ? "lgl" : "chr";
      columns.push({ name: a.name, type, values: x.v, ...(x.levels ? { levels: x.levels } : {}) });
    }
    const nrow = columns[0]?.values.length ?? 0;
    if (columns.some((c) => c.values.length !== nrow)) fail("badArgument", { arg: "data.frame()", expected: "columns of one length" }, node.pos);
    return { t: "table", src: { literal: { nrow, columns } }, pos: node.pos };
  }

  // which(tree$tip.label == "x") and which(tree$tip.label %in% c(...)): tips by label.
  which(x, node) {
    if (x?.k === "binary" && (x.op === "==" || x.op === "%in%")) {
      const l = this.eval(x.l);
      if (l.t === "tiplabels") return { t: "node", refs: strs(this.eval(x.r), "tip.label", node.pos).map((s) => ({ tips: [s] })) };
    }
    fail("computedValue", { what: deparse(node) }, node.pos);
  }

  // vapply(collapse_tips, function(tips) ape::getMRCA(tree, tips), numeric(1)): the MRCA of each set of tips.
  mrcaMap(m, node) {
    const fn = m.args.FUN?.value;
    const body = fn?.k === "function" ? fn.body : null;
    const param = fn?.params?.[0]?.name ?? fn?.params?.[0]?.value?.name;
    const call = body?.k === "call" ? fnName(body.fn) : null;
    if (!(call?.name === "getMRCA" && body.args.length === 2 && body.args[1].value?.k === "sym" && body.args[1].value.name === param)) fail("unsupportedSyntax", { what: "function" }, node.pos);
    const list = this.eval(m.args.X.value);
    if (list.t !== "list") fail("badArgument", { arg: "X", expected: "list" }, node.pos);
    return { t: "node", refs: list.items.map((it) => ({ tips: strs(it.value, "tips", node.pos) })) };
  }

  taijitree(name, node) {
    const formals = R_FORMALS[name];
    const m = matchArgs(name, formals, node.args, node.pos);
    if (name === "taijitree") {
      const tree = m.args.tree ? this.eval(m.args.tree.value) : fail("badArgument", { arg: "tree" }, node.pos);
      return newPlot(this, tree, m.args, node);
    }
    if (name === "save_plot" || name === "show_webgl" || name === "show_interactive") {
      const x = m.args.x ?? m.args.tree;
      return x ? this.eval(x.value) : NULLV;
    }
    if (name === "filter_rows" || name === "all_rows") return { t: "rows", node };
    if (FIGURE_VERBS[name]) {
      const call = new Call(this, name, m, node);
      const fig = name === "taijifigure" ? null : this.eval(m.args.fig?.value ?? fail("badArgument", { arg: "fig" }, node.pos));
      if (name !== "taijifigure" && fig?.t !== "figure") fail("notFigure", { fn: name }, node.pos);
      const next = fig ? structuredClone(fig.spec) : { figure: {}, panels: [], links: [], geoSources: [] };
      FIGURE_VERBS[name](next, call);
      call.read.add("fig");
      call.done();
      return { t: "figure", spec: next };
    }
    const verb = VERBS[name];
    if (!verb && !LAYOUT_OF[name]) fail("unsupportedFunction", { name }, node.pos);
    const first = m.args.x;
    const plot = first ? this.eval(first.value) : null;
    if (plot?.t !== "plot") fail("notPlot", { fn: name }, node.pos);
    const next = structuredClone(plot.state);
    const call = new Call(this, name, m, node);
    if (LAYOUT_OF[name]) treeVerb(next, call, LAYOUT_OF[name]);
    else verb(next, call);
    call.done();
    return { t: "plot", state: next };
  }
}

// ---- Figures ----
// taijifigure(), add_tree_panel(), add_map_panel() and add_panel_links() as generateFigureR() writes them; an argument
// that is not read here is an error (Call.done()).
const MAX_FIGURE_PANELS = 2;
const panelId = (spec, call, type) => {
  const id = call.str("id") ?? (() => {
    for (let k = 1; ; k++) if (!spec.panels.some((p) => p.id === `${type}${k}`)) return `${type}${k}`;
  })();
  if (spec.panels.some((p) => p.id === id)) fail("badArgument", { arg: "id", expected: "unique id" }, call.pos("id"));
  if (spec.panels.length >= MAX_FIGURE_PANELS) fail("tooManyPanels", { n: MAX_FIGURE_PANELS }, call.node.pos);
  return id;
};
const tableArg = (call, k) => {
  const v = call.val(k);
  if (v?.t !== "table") fail("badArgument", { arg: k, expected: "data frame" }, call.pos(k));
  return v;
};
// A palette argument: a name, colours, or colours named by category.
function paletteArg(call, k) {
  if (!call.has(k)) return null;
  const v = call.val(k);
  if (v.t !== "vec" || v.mode !== "chr") fail("badArgument", { arg: k, expected: "palette" }, call.pos(k));
  if (v.names?.some((n) => n != null)) return Object.fromEntries(v.v.map((c, i) => [v.names[i], rColorHex(c) ?? fail("badColor", { arg: k, value: c }, call.pos(k))]));
  if (v.v.length === 1) return v.v[0];
  return v.v.map((c) => rColorHex(c) ?? fail("badColor", { arg: k, value: c }, call.pos(k)));
}
const choice = (call, k, values) => {
  const v = call.str(k);
  if (v != null && !values.includes(v)) fail("badArgument", { arg: k, expected: values.join(" | ") }, call.pos(k));
  return v;
};
// Arguments of one map layer (add_map_panel() with data, and add_map_layer()): its table and columns, glyph, mappings,
// symbol settings, name, visibility and legend titles.
const MAP_LAYER_ARGS = ["longitude", "latitude", "site", "sample", "category", "count", "categories", "value", "value_stat", "mode", "glyph", "name", "visible", "color_by", "size_by", "shape_by", "shape", "palette", "na_color", "color", "alpha", "size", "min_size", "max_size", "border_color", "linewidth", "legend_titles", "legend_hidden"];
function mapLayerOf(call, id) {
  const data = tableArg(call, "data");
  const mode = choice(call, "mode", ["raw", "long", "wide"]) ?? "raw";
  const glyph = choice(call, "glyph", ["point", "bubble", "pie"]) ?? "point";
  const cats = call.has("categories") ? strs(call.val("categories"), "categories", call.pos("categories")) : [];
  const source = { spec: { mode, site: call.str("site"), lon: call.str("longitude"), lat: call.str("latitude"), sample: mode === "raw" ? call.str("sample") ?? null : null, category: mode !== "wide" ? call.str("category") ?? null : null, count: mode === "long" ? call.str("count") ?? null : null, categories: mode === "wide" ? cats : [], value: call.str("value") ?? null, valueStat: choice(call, "value_stat", ["mean", "sum", "max", "min"]) ?? "mean" } };
  for (const k of ["sample", "category", "count", "categories"]) call.read.add(k);
  const palette = paletteArg(call, "palette");
  const colorBy = choice(call, "color_by", ["none", "category", "value"]) ?? undefined;
  const titles = call.has("legend_titles") ? call.val("legend_titles") : null;
  const sym = {
    colorBy,
    sizeBy: choice(call, "size_by", ["none", "count", "value"]) ?? undefined,
    shapeBy: choice(call, "shape_by", ["none", "category"]) ?? undefined,
    shape: choice(call, "shape", ["circle", "triangle", "square", "diamond", "triangle_down"]) ?? undefined,
    color: call.color("color") ?? undefined,
    naColor: call.color("na_color") ?? undefined,
    alpha: call.num("alpha"),
    size: call.num("size"),
    minSize: call.num("min_size"),
    maxSize: call.num("max_size"),
    border: call.color("border_color") ?? undefined,
    linewidth: call.num("linewidth"),
    ...(palette != null ? ((colorBy ?? (glyph === "pie" ? "category" : "none")) === "value" ? { valuePalette: palette } : { palette }) : {}),
  };
  return {
    id,
    type: glyph,
    name: call.str("name") ?? null,
    visible: call.bool("visible") ?? true,
    data,
    source,
    symbol: Object.fromEntries(Object.entries(sym).filter(([, v]) => v !== undefined)),
    legend: {
      hidden: call.has("legend_hidden") ? strs(call.val("legend_hidden"), "legend_hidden", call.pos("legend_hidden")) : [],
      titles: titles ? Object.fromEntries((titles.t === "list" ? titles.items.map((it) => [it.name, str(it.value, "legend_titles", call.pos("legend_titles"))]) : titles.v.map((v, i) => [titles.names?.[i], v])).filter(([k]) => k)) : {},
    },
  };
}
// add_map_vector_layer() and add_map_raster_layer(): the style and a data source record (file name and path as written).
function addGeoLayer(spec, call, type) {
  const maps = spec.panels.filter((p) => p.type === "map");
  if (!maps.length) fail("noMapPanel", {}, call.node.pos);
  const id = call.str("panel");
  const p = id == null ? maps.at(-1) : maps.find((m) => m.id === id) ?? fail("badArgument", { arg: "panel", expected: maps.map((m) => m.id).join(" | ") }, call.pos("panel"));
  const path = call.str("file");
  if (!path) fail("badArgument", { arg: "file", expected: "file path" }, call.pos("file"));
  const assumedCrs = call.str("crs") ?? null;
  const encoding = type === "vector" ? (call.str("encoding") ?? null) : null;
  const base = path.split(/[\\/]/).pop();
  const key = [type, path, assumedCrs, encoding].join("|");
  if (!spec.geoSources.some((g) => g.key === key)) spec.geoSources.push({ key, kind: type, path, name: base.replace(/\.[^.]*$/, ""), files: [base], format: /\.zip$/i.test(base) ? "zip" : type === "raster" ? "tif" : "shp", assumedCrs, encoding });
  let k = 1;
  while (p.map.layers.some((l) => l.id === `layer${k}`)) k++;
  const palette = paletteArg(call, "palette");
  const titles = call.has("legend_titles") ? call.val("legend_titles") : null;
  let style;
  if (type === "vector") {
    const colorBy = choice(call, "color_by", ["none", "category", "value"]) ?? "none";
    style = {
      colorBy,
      field: call.str("field") ?? null,
      color: call.color("color") ?? undefined,
      naColor: call.color("na_color") ?? undefined,
      alpha: call.num("alpha"),
      border: call.color("border_color") ?? undefined,
      linewidth: call.num("linewidth"),
      shape: choice(call, "shape", ["circle", "triangle", "square", "diamond", "triangle_down"]) ?? undefined,
      size: call.num("size"),
      ...(palette != null ? (colorBy === "value" ? { valuePalette: palette } : { palette }) : {}),
    };
    if (colorBy !== "none" && !style.field) fail("badArgument", { arg: "field", expected: "column name" }, call.node.pos);
  } else {
    const mode = choice(call, "mode", ["auto", "rgb", "continuous", "categorical"]) ?? "auto";
    const range = call.has("range") ? nums(call.val("range"), "range", call.pos("range")) : null;
    const bands = call.has("bands") ? nums(call.val("bands"), "bands", call.pos("bands")) : null;
    style = {
      mode,
      bands,
      range,
      alpha: call.num("alpha"),
      resample: choice(call, "resample", ["auto", "nearest", "bilinear"]) ?? undefined,
      nodata: call.num("nodata") ?? null,
      // The palette belongs to the scale of the mode; "auto" and RGB leave the choice to the data, so both scales take it.
      ...(palette != null ? (mode === "continuous" ? { valuePalette: palette } : mode === "categorical" ? { palette } : { palette, ...(isLevelPalette(palette) ? {} : { valuePalette: palette }) }) : {}),
    };
  }
  call.read.add("file");
  for (const a of ["crs", "encoding"]) call.read.add(a);
  p.map.layers.unshift({
    id: `layer${k}`,
    type,
    name: call.str("name") ?? null,
    visible: call.bool("visible") ?? true,
    geo: { source: key },
    style: Object.fromEntries(Object.entries(style).filter(([, v]) => v !== undefined)),
    legend: {
      hidden: call.has("legend_hidden") ? strs(call.val("legend_hidden"), "legend_hidden", call.pos("legend_hidden")) : [],
      titles: titles ? Object.fromEntries((titles.t === "list" ? titles.items.map((it) => [it.name, str(it.value, "legend_titles", call.pos("legend_titles"))]) : titles.v.map((v, i) => [titles.names?.[i], v])).filter(([k2]) => k2)) : {},
    },
  });
}

const FIGURE_VERBS = {
  taijifigure(spec, call) {
    spec.figure = {
      arrange: choice(call, "arrange", ["horizontal", "vertical"]) ?? "horizontal",
      split: call.num("split") ?? 0.5,
      legend: choice(call, "legend", ["panels", "right", "bottom"]) ?? "panels",
      mergeLegends: call.bool("merge_legends") ?? false,
      legendStyle: { textSize: call.num("legend_text_size") ?? null, titleSize: call.num("legend_title_size") ?? null, spacing: call.num("legend_spacing") ?? null },
    };
    // A canvas: its size and margin in millimetres (canvas.js), the paper found from the size.
    const k = { mm: 1, cm: 10, in: 25.4 }[choice(call, "units", ["mm", "cm", "in"]) ?? "mm"];
    const w = call.num("width");
    const h = call.num("height");
    if ((w == null) !== (h == null)) fail("badArgument", { arg: w == null ? "width" : "height", expected: "number" }, call.node.pos);
    const background = call.color("background");
    const margin = call.num("margin");
    if (w != null) spec.figure.canvas = { enabled: true, ...presetOf(w * k, h * k), width: w * k, height: h * k, background: hex(background ?? "white"), margin: margin == null ? 10 : margin * k, layout: {}, unit: k };
  },
  set_panel_layout(spec, call) {
    const cv = spec.figure.canvas;
    if (!cv) fail("noCanvas", {}, call.node.pos);
    const id = call.str("panel");
    if (!spec.panels.some((p) => p.id === id)) fail("badArgument", { arg: "panel", expected: spec.panels.map((p) => p.id).join(" | ") }, call.pos("panel"));
    const k = call.has("units") ? { mm: 1, cm: 10, in: 25.4 }[choice(call, "units", ["mm", "cm", "in"])] : cv.unit;
    cv.layout[id] = { x: call.num("x") * k, y: call.num("y") * k, w: call.num("width") * k, h: call.num("height") * k };
  },
  add_tree_panel(spec, call) {
    const plot = call.val("plot");
    if (plot?.t !== "plot") fail("notPlot", { fn: "add_tree_panel" }, call.pos("plot"));
    spec.panels.push({ id: panelId(spec, call, "tree"), type: "tree", plot });
  },
  add_map_panel(spec, call) {
    const id = panelId(spec, call, "map");
    const extent = call.has("extent") ? call.val("extent") : null;
    const ext = !extent ? { kind: "sites", value: null } : extent.mode === "num" ? { kind: "custom", value: extent.v } : extent.v[0] === "world" || extent.v[0] === "sites" ? { kind: extent.v[0], value: null } : /^[A-Z]{3}$/.test(extent.v[0]) ? { kind: "country", value: extent.v[0] } : { kind: "continent", value: extent.v[0] };
    const meridian = call.has("central_meridian") ? call.val("central_meridian") : null;
    const parallel = call.has("central_parallel") ? call.val("central_parallel") : null;
    const offset = call.has("legend_offset") ? nums(call.val("legend_offset"), "legend_offset", call.pos("legend_offset")) : null;
    for (const k of ["width", "height", "unit"]) call.read.add(k);
    const layers = call.has("data") ? [mapLayerOf(call, "layer1")] : [];
    if (!layers.length) for (const k of MAP_LAYER_ARGS) if (call.has(k)) fail("unsupportedArgument", { fn: "add_map_panel", arg: k }, call.pos(k));
    spec.panels.push({
      id,
      type: "map",
      map: {
        extent: ext,
        projection: choice(call, "projection", ["natural_earth", "equal_earth", "equirectangular", "mercator"]) ?? "natural_earth",
        basemap: choice(call, "basemap", ["offline", "osm"]) ?? "offline",
        centralMeridian: meridian?.mode === "num" ? meridian.v[0] : "auto",
        centralParallel: parallel?.mode === "num" ? parallel.v[0] : "auto",
        style: {
          land: call.color("land_color") ?? "#e6e6e6",
          landBorder: call.color("land_border_color") ?? "#a8a8a8",
          ocean: call.color("ocean_color") ?? "#ffffff",
          graticule: call.bool("graticule") ?? false,
          graticuleLabels: call.bool("graticule_labels") ?? true,
        },
        legend: {
          position: choice(call, "legend_position", ["topright", "topleft", "bottomright", "bottomleft", "right", "bottom", "none"]) ?? "topright",
          direction: choice(call, "legend_direction", ["vertical", "horizontal"]) ?? null,
          ncol: call.num("legend_ncol") ?? null,
          textSize: call.num("legend_text_size") ?? null,
          titleSize: call.num("legend_title_size") ?? null,
          keySize: call.num("legend_key_size") ?? null,
          spacing: call.num("legend_spacing") ?? null,
          relative: offset,
        },
        layers,
      },
    });
  },
  // A layer on top of the layers of a map panel (the last map panel unless `panel` names one).
  add_map_layer(spec, call) {
    const maps = spec.panels.filter((p) => p.type === "map");
    if (!maps.length) fail("noMapPanel", {}, call.node.pos);
    const id = call.str("panel");
    const p = id == null ? maps.at(-1) : maps.find((m) => m.id === id) ?? fail("badArgument", { arg: "panel", expected: maps.map((m) => m.id).join(" | ") }, call.pos("panel"));
    let k = 1;
    while (p.map.layers.some((l) => l.id === `layer${k}`)) k++;
    p.map.layers.unshift(mapLayerOf(call, `layer${k}`));
  },
  // A geographic layer on top of the layers of a map panel (the last map panel unless `panel` names one). The file is not
  // read here: the layer refers to a data source that stays missing until the file is chosen in Studio.
  add_map_vector_layer(spec, call) {
    addGeoLayer(spec, call, "vector");
  },
  add_map_raster_layer(spec, call) {
    addGeoLayer(spec, call, "raster");
  },
  add_panel_links(spec, call) {
    const data = tableArg(call, "data");
    const ids = spec.panels.map((p) => p.id);
    const from = call.str("from");
    const to = call.str("to");
    for (const [k, v] of [["from", from], ["to", to]]) if (!ids.includes(v)) fail("badArgument", { arg: k, expected: ids.join(" | ") }, call.pos(k));
    if (spec.links.length) fail("tooManyLinks", {}, call.node.pos);
    const style = { shape: choice(call, "shape", ["curve", "straight"]) ?? "curve", curvature: call.num("curvature") ?? 0.5, color: call.color("color") ?? "#7f7f7f", linewidth: call.num("linewidth") ?? 0.3, alpha: call.num("alpha") ?? 0.7, linetype: choice(call, "linetype", LINK_LINETYPES) ?? "solid", colorBy: call.str("color_by") ?? "", palette: paletteArg(call, "palette") ?? null, naColor: call.has("na_color") ? call.color("na_color") : "#7F7F7F", show: call.bool("show") ?? true };
    spec.links.push({ data, link: { from, to, fromCol: call.str("from_id"), toCol: call.str("to_id"), style } });
  },
};

// ---- Calls of the plot functions ----

class Call {
  constructor(ev, fn, m, node) {
    this.ev = ev;
    this.fn = fn;
    this.m = m;
    this.node = node;
    this.read = new Set(["x"]);
  }
  has(k) {
    return !!this.m.args[k]?.value || this.m.dots.some((a) => a.name === k);
  }
  ast(k) {
    this.read.add(k);
    return this.m.args[k]?.value ?? this.m.dots.find((a) => a.name === k)?.value ?? null;
  }
  pos(k) {
    return this.ast(k)?.pos ?? this.node.pos;
  }
  val(k) {
    const a = this.ast(k);
    if (!a) return undefined;
    const v = this.ev.eval(a);
    if (v?.t === "unbound") fail("unknownObject", { name: v.name }, v.pos);
    return v;
  }
  num(k) {
    return this.has(k) ? num(this.val(k), k, this.pos(k)) : undefined;
  }
  str(k) {
    return this.has(k) ? str(this.val(k), k, this.pos(k)) : undefined;
  }
  bool(k) {
    return this.has(k) ? bool(this.val(k), k, this.pos(k)) : undefined;
  }
  // A column given as a bare name or a string.
  column(k) {
    const a = this.ast(k);
    if (!a) return undefined;
    if (a.k === "sym" && !this.ev.env.has(a.name)) return a.name;
    return str(this.ev.eval(a), k, a.pos);
  }
  // color = <column> | "<colour>"
  colorOrColumn(k) {
    const a = this.ast(k);
    if (!a) return undefined;
    if (a.k === "sym" && !this.ev.env.has(a.name)) return { column: a.name };
    const v = this.ev.eval(a);
    if (v.t === "vec" && v.mode === "lgl" && v.v[0] == null) return { color: null };
    return { color: colorValue(str(v, k, a.pos), k, a.pos) };
  }
  color(k) {
    if (!this.has(k)) return undefined;
    const v = this.val(k);
    if (v.t === "vec" && v.mode === "lgl" && v.v.length === 1 && v.v[0] == null) return null;
    return colorValue(str(v, k, this.pos(k)), k, this.pos(k));
  }
  done() {
    const extra = [...Object.keys(this.m.args), ...this.m.dots.map((a) => a.name ?? "...")].filter((k) => !this.read.has(k));
    if (extra.length) fail("unsupportedArgument", { fn: this.fn, arg: extra[0] }, (this.m.args[extra[0]] ?? this.m.dots.find((a) => (a.name ?? "...") === extra[0]))?.pos ?? this.node.pos);
  }
}

function colorValue(s, what, pos) {
  if (!rColorHex(s)) fail("badColor", { arg: what, value: s }, pos);
  return s;
}
const hex = (s) => (s == null ? null : rColorHex(s));
const rgba = (s) => (s == null ? null : rColorRgba(s));

function newPlot(ev, tree, args, node) {
  if (tree?.t === "plot") fail("badArgument", { arg: "tree", expected: "tree" }, node.pos);
  const src = tree?.t === "tree" ? tree.src : tree?.t === "unbound" ? { expr: tree.name } : tree?.t === "external" ? { expr: tree.expr } : fail("badArgument", { arg: "tree", expected: "tree", found: tree ? describe(tree) : "missing" }, node.pos);
  if (src.plot) fail("unsupportedSyntax", { what: "taijitree(<plot>$tree)" }, node.pos);
  const extra = Object.keys(args).filter((k) => !["tree", "branch.length", "branch_length", "verbose", "width", "height", "unit"].includes(k));
  if (extra.length) fail("unsupportedArgument", { fn: "taijitree", arg: extra[0] }, args[extra[0]].pos);
  const blAst = args["branch.length"]?.value ?? args.branch_length?.value;
  let branchLength = { mode: "tree", value: null };
  if (blAst) {
    const v = ev.eval(blAst);
    if (v.t === "vec" && v.mode === "num") branchLength = { mode: "fixed", value: num(v, "branch.length", blAst.pos) };
    else {
      const s = str(v, "branch.length", blAst.pos);
      branchLength = s === "none" ? { mode: "none", value: null } : s === "branch.length" ? branchLength : { mode: "column", value: s };
    }
  }
  const panel = {};
  for (const k of ["width", "height"]) if (args[k]) panel[k] = num(ev.eval(args[k].value), k, args[k].pos);
  if (args.unit) panel.unit = str(ev.eval(args.unit.value), "unit", args.unit.pos);
  return { t: "plot", state: { ...emptyState(), tree: { ...src, pos: node.pos }, branchLength, panel: Object.keys(panel).length ? { width: panel.width ?? 50, height: panel.height ?? 50, unit: panel.unit ?? "mm" } : null } };
}

function emptyState() {
  return {
    tree: null,
    branchLength: { mode: "tree", value: null },
    drawn: false,
    joins: [],
    tables: {},
    reroots: [],
    clades: [],
    rotations: [],
    layout: "rectangular",
    openAngle: 15,
    lineWidth: "auto",
    branchLine: { linetype: "solid", lineend: "round" },
    ladderize: true,
    right: false,
    collapse: { nodes: [], shape: "max", isosceles: false, style: { ...WEDGE_DEFAULT }, styleExplicit: {} },
    wedgeColors: [],
    branch: { colorBy: null, color: null, continuous: true },
    layers: [],
    theme: { ...THEME_DEFAULT },
    themeExplicit: {},
    font: { ...FONT_DEFAULT },
    orientation: { ...ORIENT_DEFAULT },
    panel: null,
    cladeColors: [],
    tipLabelColors: [],
    curvature: 0,
    rename: null,
    legend: { position: "right", titles: {}, hjust: 0, vjust: 0, titleStyle: null, hidden: [], shown: [], order: [], textSize: null, spacing: null },
  };
}

// ---- Node references ----
// Kept abstract ({ num } an R node number, { tips } the MRCA of tips) until the tree is known.

function nodeRefs(call, k) {
  const a = call.ast(k);
  if (!a) return null;
  const v = call.ev.eval(a);
  if (v.t === "node") return v.refs;
  if (v.t === "vec" && v.mode === "num") return v.v.map((n) => ({ num: n }));
  fail("badArgument", { arg: k, expected: "node" }, a.pos);
}

const keepCollapseOf = (call) => (call.has("keep_collapse") && !call.bool("keep_collapse") ? { keepCollapse: false } : {});

// node = ... or tips = ... of the adjust_*() functions (tips: one tip, a pair, or a list of either).
function selectRefs(call) {
  if (call.has("node")) return nodeRefs(call, "node");
  if (call.has("tips")) {
    const v = call.val("tips");
    if (v.t === "list") return v.items.map((it) => ({ tips: strs(it.value, "tips", call.pos("tips")) }));
    const tips = strs(v, "tips", call.pos("tips"));
    return tips.length === 2 ? [{ tips }] : tips.map((t) => ({ tips: [t] }));
  }
  fail("badArgument", { arg: "node", expected: "node" }, call.node.pos);
}

// ---- Data ----

function tableKey(src) {
  return JSON.stringify(src.literal ? { literal: src.literal.columns.map((c) => c.name).join("\u0001") + src.literal.nrow, n: src.n } : src);
}

function tableOf(state, call, k) {
  const a = call.ast(k);
  const v = a ? call.ev.eval(a) : undefined;
  const t =
    v?.t === "table" ? v
    : v?.t === "path" ? { t: "table", src: v.src }
    : v?.t === "vec" && v.mode === "chr" && v.v.length === 1 && v.v[0] != null ? { t: "table", src: { file: v.v[0] } }
    : v?.t === "unbound" ? { t: "table", src: { expr: v.name } }
    : v?.t === "external" ? { t: "table", src: { expr: v.expr } }
    : null;
  if (!t) fail("badArgument", { arg: k, expected: "data.frame", found: v ? describe(v) : "missing" }, call.pos(k));
  const src = t.src.literal ? { ...t.src, n: Object.keys(state.tables).length } : t.src;
  const key = tableKey(src);
  if (!state.tables[key]) state.tables[key] = { src, pos: call.pos(k) };
  return key;
}

const byArg = (call) => {
  if (!call.has("by")) return { treeBy: "label", dataBy: null };
  const v = call.val("by");
  const s = strs(v, "by", call.pos("by"));
  if (s.length !== 1) fail("badArgument", { arg: "by", expected: "one column" }, call.pos("by"));
  return { treeBy: v.names?.[0] || s[0], dataBy: s[0] };
};

// ---- Verbs ----

function palette(call, k = "palette") {
  if (!call.has(k)) return undefined;
  const v = call.val(k);
  if (isNull(v)) return null;
  const s = strs(v, k, call.pos(k));
  if (v.names) return Object.fromEntries(s.map((c, i) => [v.names[i], c]));
  return s.length === 1 && !rColorHex(s[0]) ? s[0] : s;
}

function mapping(state, call, field) {
  const spec = { ...fieldRef(state, call, field), palette: palette(call) ?? null, naColor: call.has("na_color") ? call.color("na_color") : null };
  return spec;
}

// A column name as R sees it after the add_extra_data() joins -> the table and column Studio reads.
function fieldRef(state, call, field) {
  for (const j of state.joins) {
    const hit = j.fields?.[field];
    if (hit) return { data: j.key, field: hit };
  }
  return { data: null, field, pos: call.node.pos };
}

const setColor = (params, value, key = "color") => {
  params[key] = value;
  params[key + "Rgba"] = rgba(value);
  if (key === "color") params.autoColor = false;
};
const RGBA_OF = { fill: "fillRgba", border: "borderRgba", barColor: "barRgba", boxFill: "boxRgba", labelColor: "labelRgba", boxBorderColor: "boxBorderRgba", color: "colorRgba" };
const setPaint = (params, key, value) => {
  params[key] = value;
  params[RGBA_OF[key]] = value == null ? null : rgba(value);
};

function colorParams(state, call, params) {
  const c = call.colorOrColumn("color");
  if (!c || c.column == null) {
    palette(call);
    if (call.has("na_color")) call.color("na_color");
  }
  if (!c) return;
  if (c.column != null) {
    params.colorBy = mapping(state, call, c.column);
    params.mapped = true;
  } else setColor(params, c.color ?? "black");
}

function fontParams(call, params) {
  if (call.has("font_family")) params.family = call.str("font_family");
  if (call.has("bold")) params.bold = call.bool("bold");
  if (call.has("italic")) params.italic = call.bool("italic");
}

function boxParams(call, params) {
  if (call.has("label_box")) params.box = call.bool("label_box");
  if (call.has("fill_color")) {
    const f = call.color("fill_color");
    if (f === "transparent") params.boxFillEnabled = false;
    else {
      setPaint(params, "boxFill", f);
      params.autoBoxFill = false;
    }
  }
  if (call.has("border")) params.boxBorder = call.bool("border");
  if (call.has("border_color")) setPaint(params, "boxBorderColor", call.color("border_color"));
  if (call.has("border_linewidth")) params.boxLinewidth = call.num("border_linewidth");
  if (call.has("alpha")) params.alpha = call.num("alpha");
}

const set = (params, key, value) => {
  if (value !== undefined) params[key] = value;
};
const shapeOf = (call) => {
  if (!call.has("shape")) return undefined;
  const v = call.val("shape");
  if (v.t === "vec" && v.mode === "num") return num(v, "shape", call.pos("shape"));
  const s = str(v, "shape", call.pos("shape"));
  const code = Object.entries(SHAPES).find(([, n]) => n === s)?.[0];
  if (code == null) fail("badArgument", { arg: "shape", value: s }, call.pos("shape"));
  return Number(code);
};
const numOrAuto = (call, k) => {
  if (!call.has(k)) return undefined;
  const v = call.val(k);
  return v.t === "vec" && v.mode === "chr" && v.v[0] === "auto" ? "auto" : num(v, k, call.pos(k));
};

function addLayer(state, call, type, params, below = false) {
  if (!state.drawn) fail("noTree", { fn: call.fn }, call.node.pos);
  const layer = { type, params };
  if (below) state.layers.unshift(layer);
  else state.layers.push(layer);
}

function treeVerb(state, call, layout) {
  if (state.drawn) fail("treeTwice", {}, call.node.pos);
  state.drawn = true;
  state.layout = layout;
  state.layers.push({ type: "tree" });
  const c = call.colorOrColumn("color");
  if (c?.column != null) {
    state.branch.colorBy = mapping(state, call, c.column);
    if (call.has("internal_dominant_color") && call.bool("internal_dominant_color")) state.branch.colorBy.dominant = true;
  } else if (c?.color) state.branch.color = hex(c.color);
  if (!c) {
    palette(call);
    if (call.has("na_color")) call.color("na_color");
  }
  if (call.has("continuous")) state.branch.continuous = call.bool("continuous");
  if (call.has("internal_dominant_color")) call.bool("internal_dominant_color");
  if (call.has("open_angle")) state.openAngle = call.num("open_angle");
  set(state, "lineWidth", numOrAuto(call, "linewidth"));
  if (call.has("lineend")) state.branchLine.lineend = call.str("lineend");
  if (call.has("ladderize")) state.ladderize = call.bool("ladderize");
  if (call.has("right")) state.right = call.bool("right");
  const showAll = call.has("show_all_tip") ? call.bool("show_all_tip") : false;
  for (const k of ["auto_collapse_min_tips", "collapse_min", "collapse_max"]) if (call.has(k)) fail("unsupportedArgument", { fn: call.fn, arg: k }, call.pos(k));
  if (call.has("collapse_nodes")) state.collapse.nodes = nodeRefs(call, "collapse_nodes");
  else if (!showAll) state.autoCollapse = call.node.pos;
  if (call.has("collapse_shape")) state.collapse.shape = call.str("collapse_shape");
  if (call.has("collapse_isosceles")) state.collapse.isosceles = call.bool("collapse_isosceles");
  const n = state.collapse.nodes.length;
  const perClade = (k, values) => {
    if (values.length !== 1 && values.length !== n) fail("badArgument", { arg: k, expected: `1 or ${n} values` }, call.pos(k));
    return values;
  };
  if (call.has("collapse_fill_color")) {
    const v = call.val("collapse_fill_color");
    const fills = perClade("collapse_fill_color", v.mode === "lgl" ? v.v.map(() => null) : strs(v, "collapse_fill_color", call.pos("collapse_fill_color")));
    if (fills.length === 1 && fills[0] != null) state.collapse.style.fill = state.collapse.styleExplicit.fill = hex(fills[0]);
    else fills.forEach((f, i) => f != null && wedge(state, i).push(["fill", hex(f)]));
  }
  if (call.has("collapse_border_color")) {
    const borders = perClade("collapse_border_color", strs(call.val("collapse_border_color"), "collapse_border_color", call.pos("collapse_border_color")));
    if (borders.length === 1) {
      state.collapse.style.border = hex(borders[0]);
      if (state.collapse.style.border !== WEDGE_DEFAULT.border) state.collapse.styleExplicit.border = state.collapse.style.border;
    } else borders.forEach((b, i) => wedge(state, i).push(["border", hex(b)]));
  }
  if (call.has("collapse_alpha")) state.collapse.style.alpha = state.collapse.styleExplicit.alpha = call.num("collapse_alpha");
  if (call.has("collapse_fill_by")) {
    const v = call.val("collapse_fill_by");
    const entry = (x) => {
      if (isNull(x)) return null;
      if (x.t === "vec") return { ...fieldRef(state, call, str(x, "collapse_fill_by", call.pos("collapse_fill_by"))), from: "tips", palette: null, naColor: null };
      const get = (name) => x.items.find((it) => it.name === name)?.value;
      const pal = get("palette");
      const spec = { ...fieldRef(state, call, str(get("column"), "column", call.pos("collapse_fill_by"))), palette: pal ? (pal.names ? Object.fromEntries(pal.v.map((c, i) => [pal.names[i], c])) : pal.v.length === 1 && !rColorHex(pal.v[0]) ? pal.v[0] : pal.v) : null, naColor: get("na_color") ? str(get("na_color"), "na_color") : null };
      spec.from = get("from") ? str(get("from"), "from") : "tips";
      if (get("summary")) spec.summary = str(get("summary"), "summary");
      return spec;
    };
    const perList = v.t === "list" && v.items.every((it) => it.name == null);
    const specs = perList ? v.items.map((it) => entry(it.value)) : Array.from({ length: n }, () => entry(v));
    if (specs.length !== n) fail("badArgument", { arg: "collapse_fill_by", expected: `1 or ${n} values` }, call.pos("collapse_fill_by"));
    specs.forEach((sp, i) => sp && wedge(state, i).push(["fillBy", stripPos(sp)]));
  }
}

const stripPos = ({ pos, ...rest }) => rest;
function wedge(state, i) {
  state.wedgeColors[i] ??= [];
  return state.wedgeColors[i];
}

function highlightParams(call, balance) {
  const params = {};
  const refs = nodeRefs(call, "node");
  if (!refs || refs.length !== 1) fail("badArgument", { arg: "node", expected: "one node" }, call.pos("node"));
  params.node = refs[0];
  if (!balance && call.has("shape")) params.shape = call.str("shape");
  if (call.has("fill_color")) setPaint(params, "fill", call.color("fill_color"));
  if (call.has("border_color")) setPaint(params, "border", call.color("border_color"));
  set(params, "alpha", call.num("alpha"));
  set(params, "linewidth", call.num("linewidth"));
  set(params, "linetype", call.has("linetype") ? linetype(call, "linetype") : undefined);
  set(params, "extend", call.num("extend"));
  set(params, "extendto", call.num("extendto"));
  set(params, "expand", call.num("expand"));
  if (!balance) {
    set(params, "gradient", call.bool("gradient"));
    set(params, "gradientDirection", call.str("gradient_direction"));
    set(params, "gradientLength", call.num("gradient_length"));
  }
  return params;
}

const LINETYPES = ["blank", "solid", "dashed", "dotted", "dotdash", "longdash", "twodash"];
function linetype(call, k) {
  const v = call.val(k);
  if (v.t === "vec" && v.mode === "num") return LINETYPES[num(v, k, call.pos(k))] ?? fail("badArgument", { arg: k }, call.pos(k));
  return str(v, k, call.pos(k));
}

function textLayer(state, call, params) {
  if (call.has("fontsize")) params.fontsize = numOrAuto(call, "fontsize");
  fontParams(call, params);
  colorParams(state, call, params);
}

function extraBase(state, call, params) {
  if (call.has("data")) {
    params.data = tableOf(state, call, "data");
    Object.assign(params, byArg(call));
    if (!call.has("by")) {
      params.treeBy = "label";
      params.dataBy = null;
    }
  }
  const pal = palette(call);
  if (pal !== undefined) params.palette = pal;
  if (call.has("na_color")) params.naColor = hex(call.color("na_color"));
  for (const [k, p] of [["track", "track"], ["width", "width"], ["gap", "gap"]]) set(params, p, call.num(k));
  set(params, "alpha", call.num("alpha"));
  set(params, "legend", call.bool("legend"));
  if (call.has("limits")) params.limits = nums(call.val("limits"), "limits", call.pos("limits"));
  set(params, "axis", call.bool("axis"));
  set(params, "grid", call.bool("grid"));
}

const fieldOrColor = (call, k, params, field, colorKey) => {
  const c = call.colorOrColumn(k);
  if (!c) return;
  if (c.column != null) params[field] = c.column;
  else params[colorKey] = hex(c.color);
};

function extraVerb(type) {
  return (state, call) => {
    const params = {};
    extraBase(state, call, params);
    if (type === "extra_heatmap" || type === "extra_tile") {
      if (call.has("columns")) params.columns = strs(call.val("columns"), "columns", call.pos("columns"));
      set(params, "variable", call.column("variable"));
      set(params, "value", call.column("value"));
      if (call.has("show_colnames")) params.showColnames = call.bool("show_colnames");
    } else if (type === "extra_line") {
      params.value = call.column("value");
      set(params, "group", call.column("group"));
      fieldOrColor(call, "color", params, "colorField", "color");
      set(params, "linewidth", call.num("linewidth"));
      set(params, "linetype", call.has("linetype") ? linetype(call, "linetype") : undefined);
      set(params, "naAction", call.str("na_action"));
      set(params, "closed", call.bool("closed"));
    } else if (type === "extra_ridge") {
      if (call.has("stats")) {
        const v = call.val("stats");
        params.stats = Object.fromEntries(strs(v, "stats", call.pos("stats")).map((c, i) => [v.names?.[i], c]));
      } else params.value = call.column("value");
      fieldOrColor(call, "fill", params, "fillField", "fill");
      fieldOrColor(call, "color", params, "colorField", "color");
      set(params, "scale", call.str("scale"));
      set(params, "trim", call.bool("trim"));
      if (call.has("bw")) {
        const v = call.val("bw");
        params.bw = v.mode === "num" ? num(v, "bw") : str(v, "bw");
      }
      set(params, "adjust", call.num("adjust"));
      set(params, "points", call.num("points"));
      set(params, "height", call.num("height"));
      set(params, "side", call.str("side"));
      set(params, "baseline", call.bool("baseline"));
      if (call.has("draw_quantiles")) params.drawQuantiles = nums(call.val("draw_quantiles"), "draw_quantiles", call.pos("draw_quantiles"));
      set(params, "saturation", call.num("saturation"));
      set(params, "gradient", call.str("gradient"));
      set(params, "linewidth", call.num("linewidth"));
      set(params, "linetype", call.has("linetype") ? linetype(call, "linetype") : undefined);
      set(params, "placement", call.str("placement"));
    } else if (type === "extra_boxplot" || type === "extra_violin") {
      if (call.has("stats")) {
        const v = call.val("stats");
        params.stats = Object.fromEntries(strs(v, "stats", call.pos("stats")).map((c, i) => [v.names?.[i], c]));
      } else params.value = call.column("value");
      set(params, "boxWidth", call.num("box_width"));
      fieldOrColor(call, "fill", params, "fillField", "fill");
      fieldOrColor(call, "color", params, "colorField", "color");
      set(params, "linewidth", call.num("linewidth"));
      if (type === "extra_boxplot") {
        set(params, "coef", call.num("coef"));
        set(params, "outliers", call.bool("outliers"));
      } else {
        set(params, "scale", call.str("scale"));
        set(params, "trim", call.bool("trim"));
        if (call.has("bw")) {
          const v = call.val("bw");
          params.bw = v.mode === "num" ? num(v, "bw") : str(v, "bw");
        }
        set(params, "adjust", call.num("adjust"));
        if (call.has("draw_quantiles")) params.drawQuantiles = nums(call.val("draw_quantiles"), "draw_quantiles", call.pos("draw_quantiles"));
        set(params, "saturation", call.num("saturation"));
      }
    } else {
      params.value = call.column("value");
      fieldOrColor(call, "color", params, "colorField", "color");
      if (type === "extra_absolute_bar") set(params, "position", call.str("position"));
      if (type === "extra_point") {
        if (call.has("size")) {
          const a = call.ast("size");
          if (a.k === "sym" && !call.ev.env.has(a.name)) params.sizeField = a.name;
          else params.size = call.num("size");
        }
        if (call.has("size_range")) params.sizeRange = nums(call.val("size_range"), "size_range", call.pos("size_range"));
        set(params, "shape", shapeOf(call));
      }
    }
    if (!["extra_point", "extra_line", "extra_boxplot", "extra_violin", "extra_ridge"].includes(type)) {
      if (call.has("border_color")) params.borderColor = hex(call.color("border_color"));
      set(params, "linewidth", call.num("linewidth"));
    }
    addLayer(state, call, type, params);
  };
}

function legendField(state, field) {
  for (const j of state.joins) if (j.fields?.[field]) return j.fields[field];
  return field;
}

const VERBS = {
  add_extra_data(state, call) {
    const key = tableOf(state, call, "data");
    const j = { key };
    if (call.has("by")) j.treeBy = j.dataBy = call.str("by");
    if (call.has("tree_by")) j.treeBy = call.str("tree_by");
    if (call.has("data_by")) j.dataBy = call.str("data_by");
    j.join = call.str("join") ?? "left";
    call.bool("quiet");
    if (call.has("sheet")) state.tables[key].src.sheet = call.str("sheet");
    if (call.has("suffix")) {
      const s = strs(call.val("suffix"), "suffix", call.pos("suffix"));
      j.suffix = s[1] ?? ".extra";
    }
    state.joins.push(j);
  },
  add_highlight(state, call) {
    const params = highlightParams(call, false);
    addLayer(state, call, "highlight", params, call.has("to_bottom") && call.bool("to_bottom"));
  },
  add_balance_highlight(state, call) {
    const params = highlightParams(call, true);
    addLayer(state, call, "balance_highlight", params, call.has("to_bottom") && call.bool("to_bottom"));
  },
  add_clade_label(state, call) {
    const params = {};
    if (call.has("node")) params.nodes = nodeRefs(call, "node");
    else params.nodes = [...nodeRefs(call, "begin"), ...nodeRefs(call, "end")];
    params.label = call.str("label") ?? "";
    if (call.has("color")) {
      setColor(params, call.color("color"));
    }
    if (call.has("bar_color")) setPaint(params, "barColor", call.color("bar_color"));
    set(params, "linewidth", call.num("linewidth"));
    set(params, "barOffset", call.num("bar_offset"));
    set(params, "labelOffset", call.num("label_offset"));
    set(params, "extend", call.num("extend"));
    set(params, "align", call.bool("align"));
    set(params, "angle", numOrAuto(call, "angle"));
    set(params, "fontsize", numOrAuto(call, "fontsize"));
    fontParams(call, params);
    set(params, "hjust", call.num("hjust"));
    set(params, "box", call.bool("label_box"));
    if (call.has("fill_color")) setPaint(params, "boxFill", call.color("fill_color"));
    addLayer(state, call, "clade_label", params);
  },
  add_tip_points: (state, call) => pointVerb(state, call, "tip_points"),
  add_node_points: (state, call) => pointVerb(state, call, "node_points"),
  add_root_point: (state, call) => pointVerb(state, call, "root_point"),
  add_tip_labels(state, call) {
    const params = {};
    textLayer(state, call, params);
    set(params, "hjust", call.num("hjust"));
    set(params, "vjust", call.num("vjust"));
    set(params, "align", call.bool("align"));
    boxParams(call, params);
    rowSubset(call, params, true);
    addLayer(state, call, "tip_labels", params);
  },
  add_tip_point_lines(state, call) {
    const params = {};
    if (call.has("type")) params.linetype = linetype(call, "type");
    set(params, "linewidth", numOrAuto(call, "linewidth"));
    if (call.has("color")) params.inherit = false;
    colorParams(state, call, params);
    addLayer(state, call, "tip_point_lines", params);
  },
  add_node_labels(state, call) {
    const params = {};
    textLayer(state, call, params);
    set(params, "hjust", call.num("hjust"));
    set(params, "vjust", call.num("vjust"));
    boxParams(call, params);
    rowSubset(call, params, false);
    addLayer(state, call, "node_labels", params);
  },
  add_branch_lengths(state, call) {
    const params = {};
    set(params, "digits", call.num("digits"));
    textLayer(state, call, params);
    set(params, "vjust", call.num("vjust"));
    addLayer(state, call, "branch_lengths", params);
  },
  add_root_edge(state, call) {
    const params = {};
    set(params, "rootedge", call.num("rootedge"));
    if (call.has("color")) setColor(params, call.color("color"));
    set(params, "linewidth", numOrAuto(call, "linewidth"));
    if (call.has("type")) params.linetype = linetype(call, "type");
    set(params, "alpha", call.num("alpha"));
    set(params, "lineend", call.str("lineend"));
    addLayer(state, call, "root_edge", params);
  },
  add_scale_grid(state, call) {
    const params = {};
    if (call.has("position")) params.position = nums(call.val("position"), "position", call.pos("position"));
    set(params, "interval", call.num("interval"));
    if (call.has("labels")) {
      const v = call.val("labels");
      params.labels = v.mode === "lgl" ? bool(v, "labels") : v.v.map(String);
    }
    set(params, "extent", call.str("extent"));
    if (call.has("color")) setPaint(params, "color", hex(call.color("color")));
    set(params, "linewidth", call.num("linewidth"));
    set(params, "linetype", call.has("linetype") ? linetype(call, "linetype") : undefined);
    set(params, "alpha", call.num("alpha"));
    set(params, "labelPosition", call.str("label_position"));
    set(params, "fontsize", call.num("fontsize"));
    fontParams(call, params);
    if (call.has("label_color")) setPaint(params, "labelColor", hex(call.color("label_color")));
    set(params, "labelOffsetX", call.num("label_offset_x"));
    set(params, "labelOffsetY", call.num("label_offset_y"));
    set(params, "time", call.str("time"));
    set(params, "reference", call.num("reference"));
    set(params, "reverse", call.bool("reverse"));
    set(params, "unit", call.str("unit"));
    addLayer(state, call, "scale_grid", params, !(call.has("to_bottom") && !call.bool("to_bottom")));
  },
  add_scale_bar(state, call) {
    const params = {};
    set(params, "length", call.num("length"));
    set(params, "position", call.str("position"));
    set(params, "unit", call.str("unit"));
    if (call.has("color")) setColor(params, hex(call.color("color")));
    set(params, "linewidth", call.num("linewidth"));
    set(params, "fontsize", numOrAuto(call, "fontsize"));
    fontParams(call, params);
    addLayer(state, call, "scale_bar", params);
  },
  add_link(state, call) {
    const begin = nodeRefs(call, "begin");
    const end = nodeRefs(call, "end");
    if (!begin || !end || begin.length !== end.length) fail("badArgument", { arg: "end", expected: `${begin?.length ?? 0} nodes` }, call.pos("end"));
    const params = { pairs: begin.map((b, i) => [b, end[i]]) };
    set(params, "curve", call.num("curve"));
    set(params, "smooth", call.num("smooth"));
    set(params, "direction", call.str("direction"));
    if (call.has("color")) setColor(params, call.color("color"));
    set(params, "linewidth", call.num("linewidth"));
    set(params, "alpha", call.num("alpha"));
    if (call.has("type")) params.linetype = linetype(call, "type");
    addLayer(state, call, "link", params);
  },
  add_node_range(state, call) {
    const params = { range: call.column("range") };
    set(params, "center", call.str("center"));
    colorParams(state, call, params);
    set(params, "linewidth", call.num("linewidth"));
    set(params, "alpha", call.num("alpha"));
    addLayer(state, call, "node_range", params);
  },
  add_annotation_text(state, call) {
    const params = {};
    const a = call.ast("label");
    if (!a) fail("badArgument", { arg: "label" }, call.node.pos);
    if (a.k === "sym" && !call.ev.env.has(a.name)) {
      if (a.name === "node" || a.name === "label") params.source = a.name;
      else if (call.has("digits")) Object.assign(params, { source: "annotation", annotation: a.name });
      else {
        const ref = fieldRef(state, call, a.name);
        Object.assign(params, { source: "field", field: ref.field, data: ref.data });
      }
    } else Object.assign(params, { source: "text", text: str(call.ev.eval(a), "label", a.pos) });
    if (params.source === "annotation") {
      set(params, "digits", call.num("digits"));
      set(params, "left", call.str("left"));
      set(params, "right", call.str("right"));
      set(params, "sep", call.str("sep"));
    }
    const rows = rowSelection(call);
    params.scope = rows.scope;
    if (rows.nodes) params.nodes = rows.nodes;
    if (call.has("fontsize")) params.fontsize = numOrAuto(call, "fontsize");
    fontParams(call, params);
    colorParams(state, call, params);
    set(params, "hjust", call.num("hjust"));
    set(params, "vjust", call.num("vjust"));
    boxParams(call, params);
    addLayer(state, call, "annotation_text", params);
  },
  add_extra_heatmap: extraVerb("extra_heatmap"),
  add_extra_tile: extraVerb("extra_tile"),
  add_extra_absolute_bar: extraVerb("extra_absolute_bar"),
  add_extra_relative_bar: extraVerb("extra_relative_bar"),
  add_extra_point: extraVerb("extra_point"),
  add_extra_tip_connect_line: extraVerb("extra_line"),
  add_extra_boxplot: extraVerb("extra_boxplot"),
  add_extra_violin: extraVerb("extra_violin"),
  add_extra_ridge: extraVerb("extra_ridge"),
  add_node_pie(state, call) {
    const params = { data: tableOf(state, call, "data") };
    if (call.has("tips")) {
      params.treeBy = "mrca";
      params.tips = strs(call.val("tips"), "tips", call.pos("tips"));
    } else if (call.has("by")) Object.assign(params, byArg(call));
    if (call.has("columns")) params.columns = strs(call.val("columns"), "columns", call.pos("columns"));
    set(params, "category", call.str("category"));
    set(params, "value", call.str("value"));
    set(params, "format", call.str("format"));
    set(params, "sizeBy", call.str("size_by"));
    if (call.has("size_range")) params.sizeRange = nums(call.val("size_range"), "size_range", call.pos("size_range"));
    set(params, "size", call.num("size"));
    set(params, "sizeUnit", call.str("size_unit"));
    const pal = palette(call);
    if (pal !== undefined) params.palette = Array.isArray(pal) ? pal.map(hex) : pal && typeof pal === "object" ? Object.fromEntries(Object.entries(pal).map(([k, v]) => [k, hex(v)])) : pal;
    set(params, "startAngle", call.num("start_angle"));
    if (call.has("border_color")) params.borderColor = hex(call.color("border_color"));
    set(params, "linewidth", call.num("linewidth"));
    set(params, "alpha", call.num("alpha"));
    set(params, "legend", call.bool("legend"));
    addLayer(state, call, "node_pie", params);
  },
  adjust_size(state, call) {
    state.panel = { width: call.has("width") ? numOrNa(call, "width") : null, height: call.has("height") ? numOrNa(call, "height") : null, unit: call.str("unit") ?? "mm" };
  },
  // Every call sets the four values (R defaults for those not given), as adjust_tree_theme() does; the given ones are
  // the explicit settings.
  adjust_tree_theme(state, call) {
    const t = { ...THEME_DEFAULT };
    const explicit = {};
    if (call.has("preset")) t.preset = explicit.preset = call.str("preset");
    if (call.has("bgcolor")) t.bgcolor = explicit.bgcolor = call.color("bgcolor") === "transparent" ? "transparent" : hex(call.color("bgcolor"));
    if (call.has("fgcolor")) t.fgcolor = explicit.fgcolor = hex(call.color("fgcolor"));
    if (call.has("fontsize")) t.fontsize = explicit.fontsize = call.num("fontsize");
    state.theme = t;
    state.themeExplicit = explicit;
    // The legend colours that follow fgcolor / bgcolor (written by Studio with a dark theme).
    for (const a of call.m.dots) {
      if (!["legend.text", "legend.title", "legend.background", "legend.key"].includes(a.name)) fail("unsupportedArgument", { fn: call.fn, arg: a.name ?? "..." }, a.pos);
      const el = call.ev.eval(a.value);
      if (el.t !== "element") fail("unsupportedArgument", { fn: call.fn, arg: a.name }, a.pos);
      call.read.add(a.name);
    }
  },
  adjust_font(state, call) {
    if (call.has("family")) state.font.family = call.str("family");
    if (call.has("fontsize")) state.font.size = numOrAuto(call, "fontsize");
    if (call.has("color")) state.font.color = hex(call.color("color"));
    if (call.has("bold")) state.font.bold = call.bool("bold");
    if (call.has("italic")) state.font.italic = call.bool("italic");
    if (call.has("reset") && call.bool("reset")) state.font = { ...FONT_DEFAULT };
  },
  adjust_tree_rotation(state, call) {
    if (call.has("angle")) state.orientation.angle = call.num("angle");
    if (call.has("mirror")) state.orientation.mirror = call.str("mirror");
  },
  adjust_branch_line(state, call) {
    if (call.has("type")) state.branchLine.linetype = linetype(call, "type");
  },
  adjust_branch_curvature(state, call) {
    state.curvature = call.num("curvature") ?? 0;
  },
  adjust_clade_color(state, call) {
    if (call.bool("reset")) state.cladeColors = [];
    if (!call.has("node") && !call.has("tips")) return;
    const color = hex(call.color("color"));
    for (const ref of selectRefs(call)) state.cladeColors.push({ ref, color });
  },
  adjust_tip_label_color(state, call) {
    if (call.bool("reset")) state.tipLabelColors = [];
    if (!call.has("node") && !call.has("tips") && !call.has("label")) return;
    const color = call.has("color") ? (isNull(call.val("color")) ? null : hex(call.color("color"))) : null;
    if (call.has("label")) state.tipLabelColors.push({ labels: strs(call.val("label"), "label", call.pos("label")), color });
    else for (const ref of selectRefs(call)) state.tipLabelColors.push({ ref, color });
  },
  adjust_rename_label(state, call) {
    if (call.bool("reset")) {
      state.rename = null;
      return;
    }
    const key = tableOf(state, call, "data");
    state.rename = { table: key, id: call.str("id") ?? "id", name: call.str("name") ?? "name" };
  },
  adjust_reroot(state, call) {
    if (call.bool("reset")) fail("unsupportedArgument", { fn: call.fn, arg: "reset" }, call.pos("reset"));
    const refs = selectRefs(call);
    if (refs.length !== 1) fail("badArgument", { arg: "node", expected: "one node" }, call.node.pos);
    const branch = call.has("branch") ? call.bool("branch") : false;
    const position = call.has("position") ? call.num("position") : 0.5;
    state.reroots.push({ ref: refs[0], branch, position });
  },
  adjust_rotate(state, call) {
    if (call.bool("reset")) state.rotations = [];
    if (!call.has("node") && !call.has("tips")) return;
    const times = call.has("times") ? call.num("times") : 1;
    for (const ref of selectRefs(call)) state.rotations.push({ ref, times });
  },
  remove_tip(state, call) {
    state.reroots.push({ remove: "tip", tips: strs(call.val("tips"), "tips", call.pos("tips")), ...keepCollapseOf(call) });
  },
  remove_tip_except(state, call) {
    state.reroots.push({ remove: "keep", tips: strs(call.val("tips"), "tips", call.pos("tips")), ...keepCollapseOf(call) });
  },
  remove_clade(state, call) {
    state.reroots.push({ remove: "clade", refs: selectRefs(call), ...keepCollapseOf(call) });
  },
  adjust_collapse(state, call) {
    if (call.has("map")) fail("unsupportedArgument", { fn: "adjust_collapse", arg: "map" }, call.pos("map"));
    if (call.has("force")) fail("unsupportedArgument", { fn: "adjust_collapse", arg: "force" }, call.pos("force"));
    const v = call.val("tips");
    if (v.t !== "list") fail("badArgument", { arg: "tips", expected: "list" }, call.pos("tips"));
    for (const it of v.items) state.clades.push({ id: it.name, ref: { tips: strs(it.value, "tips", call.pos("tips")) } });
  },
  adjust_legend_guide(state, call) {
    const field = legendField(state, call.str("field"));
    const show = call.has("show") ? call.bool("show") : true;
    const L = state.legend;
    if (!show) {
      L.hidden = [...new Set([...L.hidden, field])];
      L.shown = L.shown.filter((f) => f !== field);
    } else if (call.has("order")) {
      L.order = L.order.filter((f) => f !== field);
      L.order.splice(Math.max(0, call.num("order") - 1), 0, field);
    } else {
      L.hidden = L.hidden.filter((f) => f !== field);
      L.shown = [...new Set([...L.shown, field])];
    }
  },
  adjust_legend_title(state, call) {
    const style = {};
    set(style, "fontsize", call.num("fontsize"));
    set(style, "face", call.str("face"));
    if (call.has("color")) style.color = call.color("color");
    if (call.has("family")) style.family = call.str("family");
    if (Object.keys(style).length) state.legend.titleStyle = { ...(state.legend.titleStyle ?? {}), ...style };
    if (call.has("title")) {
      if (!call.has("field")) fail("unsupportedArgument", { fn: call.fn, arg: "title" }, call.pos("title"));
      state.legend.titles[legendField(state, call.str("field"))] = call.str("title");
    } else if (call.has("field")) call.str("field");
  },
  adjust_legend_position(state, call) {
    if (call.has("position")) state.legend.position = call.str("position");
    if (call.has("relative")) state.legend.relative = nums(call.val("relative"), "relative", call.pos("relative"));
    set(state.legend, "hjust", call.num("hjust"));
    set(state.legend, "vjust", call.num("vjust"));
  },
  adjust_legend_style(state, call) {
    set(state.legend, "textSize", call.num("text_size"));
    set(state.legend, "spacing", call.num("spacing"));
  },
};

function numOrNa(call, k) {
  const v = call.val(k);
  return v.t === "vec" && v.v[0] == null ? null : num(v, k, call.pos(k));
}

// data = all_rows() / filter_rows(isTip) / filter_rows(!isTip) / filter_rows(node %in% ...): the scope of the rows and,
// for the last, the nodes; any other selection depends on data Studio does not evaluate and is reported.
function rowSelection(call) {
  const d = call.ast("data");
  if (!d) return { scope: "all" };
  const rows = call.ev.eval(d);
  const f = rows.t === "rows" ? rows.node : null;
  const cond = f && fnName(f.fn)?.name === "filter_rows" && f.args.length === 1 ? f.args[0].value : null;
  if (f && fnName(f.fn)?.name === "all_rows") return { scope: "all" };
  if (cond?.k === "sym" && cond.name === "isTip") return { scope: "tips" };
  if (cond?.k === "unary" && cond.op === "!" && cond.x.k === "sym" && cond.x.name === "isTip") return { scope: "internal" };
  if (cond?.k === "binary" && cond.op === "%in%" && cond.l.k === "sym" && cond.l.name === "node") {
    const v = call.ev.eval(cond.r);
    return { scope: "nodes", nodes: v.t === "node" ? v.refs : nums(v, "node", cond.r.pos).map((n) => ({ num: n })) };
  }
  fail("computedValue", { what: deparse(d) }, d.pos);
}

// data = of a point or label layer of tips (`tips` true) or internal nodes: a node list narrows it and the other kind's
// scope leaves it empty, as in R; its own kind's scope and all_rows() keep every row.
function rowSubset(call, params, tips) {
  const rows = rowSelection(call);
  if (rows.nodes) params.nodes = rows.nodes;
  else if (rows.scope === (tips ? "internal" : "tips")) params.nodes = [];
}

function pointVerb(state, call, type) {
  const params = {};
  set(params, "size", numOrAuto(call, "size"));
  colorParams(state, call, params);
  set(params, "shape", shapeOf(call));
  if (type !== "root_point") rowSubset(call, params, type === "tip_points");
  addLayer(state, call, type, params);
}

// ---- Resolution against the workspace ----

// The tree the script draws: the workspace tree when the script names it, else a tree whose text is in the script or
// in the package examples. A file Studio has not opened cannot be read and is reported.
function resolveTree(src, ctx) {
  const cur = ctx.source ?? {};
  const has = !!ctx.tree;
  const base = (name) => String(name ?? "").replace(/^.*[\\/]/, "");
  if (src.text != null) {
    if (has && cur.newick != null && cur.newick.trim() === src.text.trim()) return { kind: "current" };
    return { kind: "text", text: src.text, name: null };
  }
  if (src.builtin != null) {
    if (has && cur.example === src.builtin) return { kind: "current" };
    const text = ctx.exampleFiles?.[src.builtin];
    if (text == null) fail("missingTree", { name: src.builtin }, src.pos);
    return { kind: "text", text, name: src.builtin, example: src.builtin };
  }
  if (src.file != null) {
    if (has && cur.kind !== "widget" && base(cur.name) === base(src.file)) return { kind: "current" };
    fail("missingTree", { name: src.file }, src.pos);
  }
  if (src.expr != null) {
    if (has && cur.kind === "widget" && (!cur.expr || cur.expr === src.expr || src.expr === "tree")) return { kind: "current" };
    if (has && src.expr === "tree") return { kind: "current" };
    fail("missingTree", { name: src.expr }, src.pos);
  }
  fail("missingTree", { name: "tree" }, src.pos);
}

// A table of the script -> a table of the workspace (same object, example file, path or file name), or a new one for
// data.frame() literals. Missing files are reported.
function resolveTable(entry, ctx, added) {
  const src = entry.src;
  const base = (name) => String(name ?? "").replace(/^.*[\\/]/, "");
  const list = ctx.datasets ?? [];
  if (src.literal) {
    const same = list.find((d) => sameTable(d.table, src.literal));
    if (same) return same.id;
    const id = `r${added.length + 1}`;
    added.push({ id, fields: { name: `r_data_${added.length + 1}`, file: null, table: src.literal } });
    return id;
  }
  if (src.expr != null) {
    const hit = list.find((d) => d.expr === src.expr);
    if (hit) return hit.id;
    fail("missingData", { name: src.expr }, entry.pos);
  }
  if (src.builtin != null) {
    const hit = list.find((d) => d.builtin === src.builtin);
    if (hit) return hit.id;
    const text = ctx.exampleTable?.(src.builtin);
    if (text == null) fail("missingData", { name: src.builtin }, entry.pos);
    const id = `r${added.length + 1}`;
    added.push({ id, fields: { name: src.builtin, file: src.builtin, format: "csv", table: tableFromText(text, src.builtin), builtin: src.builtin } });
    return id;
  }
  const hit = list.find((d) => (d.path && d.path === src.file) || base(d.path) === base(src.file) || d.file === base(src.file) || d.name === base(src.file) || (d.editedFile && d.editedFile === base(src.file)));
  if (hit) return hit.id;
  fail("missingData", { name: src.file }, entry.pos);
}

function sameTable(a, b) {
  if (!a || a.nrow !== b.nrow || a.columns.length !== b.columns.length) return false;
  return a.columns.every((c, i) => c.name === b.columns[i].name && c.values.length === b.columns[i].values.length && c.values.every((v, k) => (v ?? null) === (b.columns[i].values[k] ?? null)));
}

function joinFields(join, columns, existing) {
  const local = joinNames(columns, join.dataBy);
  const joined = joinNames(columns, join.dataBy, existing, join.suffix);
  const fields = {};
  for (const n of columns) {
    if (n === join.dataBy) continue;
    const name = joined.name(n);
    fields[name] = local.name(n);
    existing.add(name);
  }
  return fields;
}

const MAX_TIPS_SHOWN = 20000;

// Turns the evaluated plot into a configuration for `tree` with node references in the form the source uses
// (node numbers for a tree from R, tip pairs otherwise).
function toConfig(state, ctx, tree, source, tableIds) {
  const widget = source.kind === "widget";
  const byLabel = new Map();
  for (let i = 0; i < tree.n; i++) {
    const l = labelOf(tree, i);
    if (!byLabel.has(l)) byLabel.set(l, i);
  }
  const byId = new Map();
  for (let v = 0; v < tree.N; v++) byId.set(idOf(tree, v), v);
  const topology = state.reroots.length > 0;
  const vertexOf = (ref) => {
    if (ref.num != null) {
      const v = byId.get(ref.num);
      if (v == null) fail("missingNode", { ref: String(ref.num) });
      return v;
    }
    const tips = ref.tips.map((s) => {
      const v = byLabel.get(s);
      if (v == null) fail("missingNode", { ref: s });
      return v;
    });
    let lo = Math.min(...tips);
    let hi = Math.max(...tips);
    if (lo === hi) return lo;
    let v = tree.parent[lo];
    while (v >= 0 && tree.tipLo[v] + tree.tipCount[v] - 1 < hi) v = tree.parent[v];
    return v;
  };
  const pairOf = (v) => {
    const lo = v < tree.n ? v : tree.tipLo[v];
    return [labelOf(tree, lo), labelOf(tree, v < tree.n ? v : lo + tree.tipCount[v] - 1)];
  };
  // After re-rooting or removals the references are resolved against the edited tree when the figure is applied.
  const ref = (r) => {
    if (topology) {
      if (widget) return r.num != null ? r.num : fail("unsupportedSyntax", { what: "tips after adjust_reroot()" });
      if (r.tips && r.tips.length <= 2) return [r.tips[0], r.tips.at(-1)];
      fail("unsupportedSyntax", { what: "node numbers after adjust_reroot()" });
    }
    if (widget && r.num != null) return vertexOf(r) >= 0 ? r.num : null;
    if (!widget && r.tips && r.tips.length <= 2) {
      vertexOf(r);
      return [r.tips[0], r.tips.at(-1)];
    }
    const v = vertexOf(r);
    return widget ? idOf(tree, v) : pairOf(v);
  };
  const field = (spec) => (spec ? { ...stripPos(spec), data: spec.data == null ? null : tableIds[spec.data] } : spec);

  const layers = state.layers.map((l) => {
    if (l.type === "tree") return { type: "tree" };
    const p = { ...l.params };
    if (p.node) p.node = ref(p.node);
    if (p.nodes) p.nodes = p.nodes.map(ref);
    if (p.pairs) p.pairs = p.pairs.map(([a, b]) => [ref(a), ref(b)]);
    if (p.colorBy) p.colorBy = field(p.colorBy);
    if (l.type === "annotation_text" && p.source === "field") p.data = p.data == null ? null : tableIds[p.data];
    else if (p.data != null) p.data = tableIds[p.data];
    return { type: l.type, visible: true, params: p };
  });
  const nodes = state.collapse.nodes.map(ref);
  const wedgeColors = [];
  state.wedgeColors.forEach((entries, i) => {
    if (!entries) return;
    const w = { ref: nodes[i] };
    for (const [k, v] of entries) w[k] = k === "fillBy" ? field(v) : v;
    wedgeColors.push(w);
  });
  const reroots = state.reroots.map((s) => (s.remove === "tip" || s.remove === "keep" ? s : s.remove === "clade" ? { remove: "clade", refs: s.refs.map((r) => (r.tips ? [r.tips[0], r.tips.at(-1)] : widget ? r.num : fail("unsupportedSyntax", { what: "remove_clade(node =)" }))), ...(s.keepCollapse === false ? { keepCollapse: false } : {}) } : { ref: ref(s.ref), branch: s.branch, position: s.position }));
  const config = {
    version: CONFIG_VERSION,
    ...(widget ? { nodeRefs: "id" } : {}),
    source: { ...source, ladderize: state.ladderize, right: state.right, reroots },
    layout: state.layout,
    openAngle: state.openAngle,
    lineWidth: state.lineWidth,
    branchLine: { ...state.branchLine },
    branchLength: { ...state.branchLength },
    theme: { ...state.theme },
    themeExplicit: { ...state.themeExplicit },
    font: { ...state.font },
    orientation: { ...state.orientation },
    panel: state.panel,
    collapse: { nodes, ...(state.clades.length ? { clades: state.clades.map((c) => ({ ref: ref(c.ref), id: c.id, collapsed: true })) } : {}), shape: state.collapse.shape, isosceles: state.collapse.isosceles, style: { ...state.collapse.style }, styleExplicit: { ...state.collapse.styleExplicit }, height: { rel: FULL_HEIGHT.rel } },
    layers,
    branch: { colorBy: field(state.branch.colorBy), color: state.branch.color, continuous: state.branch.continuous },
    legend: { ...state.legend },
    rotations: state.rotations.map((r) => ({ ref: ref(r.ref), times: r.times })),
    cladeColors: state.cladeColors.map((r) => ({ ref: ref(r.ref), color: r.color })),
    tipLabelColors: state.tipLabelColors.map((r) => (r.labels ? r : { ref: ref(r.ref), color: r.color })),
    wedgeColors,
    curvature: state.curvature,
    ...(state.rename ? { rename: { ...state.rename, table: tableIds[state.rename.table] } } : {}),
  };
  if (state.autoCollapse && tree.n > MAX_TIPS_SHOWN) fail("autoCollapse", { tips: tree.n }, state.autoCollapse);
  return config;
}

// Reads `code` against the workspace described by `ctx` ({ tree, source, metaColumns, datasets, exampleFiles,
// exampleTable }) and returns { config, tree, tables, joins } for applyScript(); nothing in the workspace changes.
export function readScript(code, ctx = {}) {
  if (!String(code).trim()) fail("empty", {});
  const statements = parseR(code);
  const ev = new Evaluator(ctx);
  const plot = ev.run(statements);
  if (!plot) fail("noPlot", {});
  if (plot.t === "figure") fail("figureScript", {});
  return readPlot(plot, ctx);
}

// A figure script: taijifigure() with its panels and links. `ctxOf(i)` describes the workspace a tree panel's code is
// read against (the i-th panel); `ctx` the figure (its datasets and the example tables). Returns { figure, panels, links,
// tables }: tree panels as readScript() results, map panels as map panel states, datasets by id (`tables` are new ones).
export function readFigureScript(code, ctx, ctxOf) {
  if (!String(code).trim()) fail("empty", {});
  const ev = new Evaluator(ctx);
  const fig = ev.run(parseR(code));
  if (fig?.t !== "figure") fail("noFigure", {});
  const spec = fig.spec;
  if (!spec.panels.length) fail("noPanels", {});
  if (spec.panels[0].type !== "tree") fail("firstPanel", {});
  const added = [];
  const tableId = (entry) => resolveTable(entry, ctx, added);
  const panels = spec.panels.map((p, i) => {
    if (p.type === "tree") return { id: p.id, type: "tree", result: readPlot(p.plot, ctxOf(i)) };
    return { id: p.id, type: "map", map: { ...p.map, layers: p.map.layers.map(({ data, ...l }) => (l.geo ? l : { ...l, source: { dataset: tableId(data), spec: l.source.spec } })), activeLayer: p.map.layers[0]?.id ?? null } };
  });
  const links = spec.links.map((l) => ({ ...l.link, dataset: tableId(l.data) }));
  return { figure: spec.figure, panels, links, tables: added, geoSources: spec.geoSources ?? [] };
}

function readPlot(plot, ctx) {
  const state = plot.state;
  if (!state.drawn) fail("noTree", { fn: "taijitree()" }, state.tree?.pos);
  const treeRef = resolveTree(state.tree, ctx);
  let tree = ctx.tree;
  let source;
  if (treeRef.kind === "current") {
    const { color, ...rest } = ctx.source ?? {};
    source = { ...rest, reroots: [] };
  }
  else {
    try {
      tree = parseTree(treeRef.text, { format: "auto", name: treeRef.name ?? "" }).tree;
    } catch (e) {
      fail("badTreeText", { message: e?.message ?? String(e) }, state.tree.pos);
    }
    source = { kind: "newick", name: treeRef.name, newick: treeRef.text, ...(treeRef.example ? { example: treeRef.example } : {}) };
  }
  if (source.kind === "subtree") fail("unsupportedSyntax", { what: "adjust_prune()" });
  const added = [];
  const tableIds = {};
  // The node data of an R widget (add_extra_data(<object>$node_data)) is the tree's own data in Studio.
  const own = (src) => src.expr != null && src.expr === ctx.source?.data && ctx.source?.kind === "widget";
  for (const [key, entry] of Object.entries(state.tables)) if (!own(entry.src)) tableIds[key] = resolveTable(entry, ctx, added);
  // Widget data passed as add_extra_data(<object>$node_data) is the tree's own data in Studio.
  const columnsOf = (id) => (ctx.datasets?.find((d) => d.id === id)?.table ?? added.find((a) => a.id === id)?.fields.table)?.columns.map((c) => c.name) ?? [];
  const existing = new Set([...TREE_COLUMNS, ...(ctx.metaColumns ?? [])]);
  const joins = [];
  for (const j of state.joins) {
    const src = state.tables[j.key].src;
    if (own(src)) {
      j.fields = null;
      continue;
    }
    j.fields = Object.fromEntries(Object.entries(joinFields(j, columnsOf(tableIds[j.key]), existing)).map(([r, s]) => [r, s]));
    joins.push({ id: tableIds[j.key], opts: j.dataBy ? { treeBy: j.treeBy ?? j.dataBy, dataBy: j.dataBy, join: j.join } : null });
  }
  // Field references were recorded with the R column names; map them now that the joins are known.
  const remap = (spec) => {
    if (!spec || spec.data != null) return spec;
    for (const j of state.joins) if (j.fields?.[spec.field]) return { ...spec, data: j.key, field: j.fields[spec.field] };
    return spec;
  };
  state.branch.colorBy = remap(state.branch.colorBy);
  for (const l of state.layers) {
    if (l.params?.colorBy) l.params.colorBy = remap(l.params.colorBy);
    if (l.type === "annotation_text" && l.params.source === "annotation") {
      l.params.annotation = (ctx.metaColumns ?? []).find((n) => isAnnotationName(n) && rAnnotationName(n) === l.params.annotation) ?? l.params.annotation;
    }
    if (l.type === "annotation_text" && l.params.source === "field") {
      const r = remap({ data: l.params.data, field: l.params.field });
      Object.assign(l.params, { data: r.data, field: r.field });
    }
  }
  // A numeric column summarised over the tips of a clade uses the mean unless the script names another summary.
  const numeric = (spec) => {
    const table = spec.data == null ? null : ctx.datasets?.find((d) => d.id === tableIds[spec.data])?.table ?? added.find((a) => a.id === tableIds[spec.data])?.fields.table;
    return spec.data == null ? ctx.metaKind?.(spec.field) === "num" : table?.columns.find((c) => c.name === spec.field)?.type === "num";
  };
  for (const entries of state.wedgeColors) {
    for (const e of entries ?? []) {
      if (e[0] !== "fillBy") continue;
      e[1] = remap(e[1]);
      if (e[1].from === "tips" && !e[1].summary && numeric(e[1])) e[1].summary = "mean";
    }
  }
  for (const key of ["titles"]) state.legend[key] = Object.fromEntries(Object.entries(state.legend[key]).map(([f, v]) => [remap({ data: null, field: f }).field, v]));
  state.legend.hidden = state.legend.hidden.map((f) => remap({ data: null, field: f }).field);
  state.legend.shown = state.legend.shown.map((f) => remap({ data: null, field: f }).field);
  state.legend.order = state.legend.order.map((f) => remap({ data: null, field: f }).field);
  const config = toConfig(state, ctx, tree, source, tableIds);
  return { config, tree: treeRef.kind === "current" ? null : { text: treeRef.text, name: treeRef.name, example: treeRef.example ?? null }, tables: added, joins };
}

// Applies the result of readScript() to the app. The workspace is captured first and put back when anything fails;
// settings that did not resolve on the tree are an error, never dropped.
export async function applyScript(app, result, { capture, restore } = {}) {
  const before = app.tree ? capture() : null;
  try {
    if (result.tree) {
      await app.load(result.tree.text, { name: result.tree.name });
      if (result.tree.example) app.source = { ...app.source, example: result.tree.example };
    } else if (app.source.color != null) app.source = { ...app.source, color: null };
    for (const t of result.tables) app.addTable(t.fields, t.id);
    for (const j of result.joins) {
      const ds = app.extraData.get(j.id);
      if (ds) ds.joinOpts = j.opts;
    }
    app.joinCache?.clear?.();
    const cfg = result.config;
    applyConfig(app, { ...cfg, keepColors: false });
    if (JSON.stringify(app.source.reroots ?? []) !== JSON.stringify(cfg.source.reroots ?? [])) fail("topology", {});
    if (cfg.layers.length !== app.layers.length) fail("missingNode", { ref: "layer" });
    const refs = [...(cfg.branch.colorBy ? [cfg.branch.colorBy] : []), ...cfg.layers.map((l) => l.params?.colorBy).filter(Boolean), ...cfg.wedgeColors.map((w) => w.fillBy).filter(Boolean)];
    const unresolved = refs.find((r) => !app.columnOf(r));
    if (unresolved) fail("unknownColumn", { name: unresolved.field });
    app.refreshLayers();
    app.requestRender();
    app.updatePanel();
    app.emitChange();
  } catch (e) {
    if (before) restore(before);
    throw e;
  }
}
