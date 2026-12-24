import { MAX_INLINE_NEWICK, branchContinuous, migrateConfig } from "./config.js";
import { editedFileName } from "./datatable.js";
import { SHAPES } from "./styles.js";
import { WEDGE_DEFAULT } from "./renderer.js";
import { BRANCH_LENGTH_LAYOUTS, ROOT_EDGE_LAYOUTS, rootEdgeLength } from "./overlay.js";
import { TREE_TYPE, treeIndex } from "./layers.js";
import { rangeUnavailable } from "./ranges.js";
import { resolveTimeSpec } from "./timeaxis.js";
import { ANNOTATION_FORMAT, rAnnotationName } from "./annotation.js";
import { isPolar } from "./links.js";
import { AXIS_LAYOUTS } from "./theme.js";
import { EXTRA, EXTRA_LAYOUTS, ridgePlacement } from "./extra.js";
import { SCALE_GRID_LAYOUTS, scaleGridSides, scaleGridDefaultSide } from "./scalegrid.js";
import { SCALE_BAR_POSITIONS } from "./scalebar.js";

const LAYOUT_FN = {
  rectangular: "add_rectangular_tree",
  fan: "add_fan_tree",
  circular: "add_circular_tree",
  ape: "add_ape_tree",
  radial: "add_radial_tree",
  inward_circular: "add_inward_circular_tree",
  slanted: "add_slanted_tree",
  dendrogram: "add_dendrogram_tree",
};

const ESCAPES = { "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t" };
export const rString = (s) => `"${s.replace(/[\\"\n\r\t]/g, (c) => ESCAPES[c])}"`;

function wrapNumbers(ids) {
  const lines = [];
  for (let i = 0; i < ids.length; i += 10) lines.push("  " + ids.slice(i, i + 10).join(", "));
  return `c(\n${lines.join(",\n")}\n)`;
}

function treeLines(source) {
  if (source.kind === "subtree") return [];
  if (source.kind === "widget") return source.expr ? [] : ["# `tree`: the tree passed to show_webgl()"];
  if (source.example) return [`tree <- ape::read.tree(system.file("extdata", ${rString(source.example)}, package = "taijitree"))`];
  // Protect quoted Newick labels, including escaped apostrophes, while ape parses the tree.
  if (source.quoted) return [
    "tree <- local({",
    String.raw`  text <- paste(readLines(${rString(source.name)}, warn = FALSE, encoding = "UTF-8"), collapse = "\n")`,
    `  at <- gregexpr("'(?:[^']|'')*'", text, perl = TRUE)`,
    `  labels <- regmatches(text, at)[[1L]]`,
    `  prefix <- ".quoted"`,
    `  while (grepl(prefix, text, fixed = TRUE)) prefix <- paste0(prefix, "_")`,
    `  keys <- paste0(prefix, seq_along(labels))`,
    `  if (length(labels)) regmatches(text, at) <- list(keys)`,
    `  tr <- ape::read.tree(text = text)`,
    `  for (key in c("tip.label", "node.label")) {`,
    `    i <- match(tr[[key]], keys)`,
    `    hit <- !is.na(i)`,
    String.raw`    if (any(hit)) tr[[key]][hit] <- gsub("''", "'", sub("^'(.*)'$", "\\1", labels[i[hit]]), fixed = TRUE)`,
    `  }`,
    `  tr`,
    "})",
  ];
  if (source.format) return [`tree <- taijiread_tree(${rString(source.name || "tree.json")}, format = ${rString(source.format)}, tree_index = ${(source.treeIndex ?? 0) + 1})`];
  if (source.newick != null && source.newick.length <= MAX_INLINE_NEWICK) {
    return [`tree <- ape::read.tree(text = ${rString(source.newick.trim())})`];
  }
  return [`tree <- ape::read.tree(${rString(source.name || "tree.nwk")})`];
}

const UNROOTED_R = ["ape"];

function nodeExpr(source, ref) {
  if (source.kind === "widget") return String(ref);
  const [a, b] = ref;
  return a === b ? `which(tree$tip.label == ${rString(a)})` : `ape::getMRCA(tree, c(${rString(a)}, ${rString(b)}))`;
}

// Arguments that select the node(s) of `refs` for the adjust_*() functions: node numbers in a widget session, otherwise
// tips whose most recent common ancestor is the node (a single tip for a tip).
function selectArgs(source, refs) {
  if (source.kind === "widget") return `node = ${refs.length === 1 ? refs[0] : `c(${refs.join(", ")})`}`;
  const tips = (ref) => (ref[0] === ref[1] ? rString(ref[0]) : `c(${rString(ref[0])}, ${rString(ref[1])})`);
  return `tips = ${refs.length === 1 ? tips(refs[0]) : `list(${refs.map(tips).join(", ")})`}`;
}

// remove_tip(), remove_clade() and adjust_reroot() in the order they were made, then adjust_rotate().
function removalCall(step) {
  const keep = step.keepCollapse === false ? ", keep_collapse = FALSE" : "";
  if (step.remove === "tip") return `remove_tip(tips = ${vec(step.tips)}${keep})`;
  if (step.remove === "keep") return `remove_tip_except(tips = ${vec(step.tips)}${keep})`;
  if (step.refs.every((r) => typeof r === "number")) return `remove_clade(node = ${step.refs.length === 1 ? step.refs[0] : `c(${step.refs.join(", ")})`}${keep})`;
  const sets = step.refs.map((r) => (r[0] === r[1] ? rString(r[0]) : `c(${rString(r[0])}, ${rString(r[1])})`));
  return `remove_clade(tips = ${sets.length === 1 ? sets[0] : `list(${sets.join(", ")})`}${keep})`;
}

function topologyCalls(source, rotations) {
  const out = [];
  for (const step of source.reroots ?? []) {
    if (step.remove) {
      out.push(removalCall(step));
      continue;
    }
    const args = [selectArgs(source, [step.ref])];
    if (step.branch) {
      args.push("branch = TRUE");
      if (step.position !== 0.5) args.push(`position = ${num(step.position)}`);
    }
    out.push(`adjust_reroot(${args.join(", ")})`);
  }
  for (const r of rotations ?? []) out.push(`adjust_rotate(${[selectArgs(source, [r.ref]), ...(r.times !== 1 ? [`times = ${r.times}`] : [])].join(", ")})`);
  return out;
}

// Local styles: branch curvature, clade colours (one call per colour), tip label colours (one call per rule, in order)
// and the tip label names.
function localStyleCalls(cfg, layout, notes, tables) {
  const source = cfg.source;
  const out = [];
  if (cfg.curvature > 0) {
    if (layout === "rectangular" || layout === "dendrogram") out.push(`adjust_branch_curvature(${num(cfg.curvature)})`);
    else notes.push("curvature");
  }
  const byColor = new Map();
  for (const r of cfg.cladeColors ?? []) {
    if (!byColor.has(r.color)) byColor.set(r.color, []);
    byColor.get(r.color).push(r.ref);
  }
  for (const [color, refs] of byColor) out.push(`adjust_clade_color(${selectArgs(source, refs)}, color = ${rString(color)})`);
  for (const r of cfg.tipLabelColors ?? []) {
    const target = r.labels ? `label = ${vec(r.labels)}` : selectArgs(source, [r.ref]);
    out.push(`adjust_tip_label_color(${target}, color = ${r.color ? rString(r.color) : "NULL"})`);
  }
  const rename = cfg.rename;
  const table = rename && tables.get(rename.table);
  if (table) out.push(`adjust_rename_label(${table.expr}, id = ${rString(rename.id)}, name = ${rString(rename.name)})`);
  return out;
}

const num = (x) => String(Number(x));
const isBlack = (c) => c === "black" || String(c).toUpperCase() === "#000000";
const isWhite = (c) => c === "white" || String(c).toUpperCase() === "#FFFFFF";
const color = (x) => (x == null ? "NA" : rString(x));

function highlightCall(source, a, below = false) {
  const args = [`node = ${nodeExpr(source, a.node)}`];
  if (a.shape !== "auto") args.push(`shape = ${rString(a.shape)}`);
  if (a.fill !== "steelblue") args.push(`fill_color = ${color(a.fill)}`);
  if (a.border != null) args.push(`border_color = ${color(a.border)}`);
  if (a.alpha !== 0.5) args.push(`alpha = ${num(a.alpha)}`);
  if (a.border != null && a.linewidth != null && a.linewidth !== 0.5) args.push(`linewidth = ${num(a.linewidth)}`);
  if (a.border != null && a.linetype && a.linetype !== "solid") args.push(`linetype = ${rString(a.linetype)}`);
  if (a.extend !== 0) args.push(`extend = ${num(a.extend)}`);
  if (a.extendto != null) args.push(`extendto = ${num(a.extendto)}`);
  if (a.gradient) args.push("gradient = TRUE");
  if (a.gradient && a.gradientDirection !== "right") args.push(`gradient_direction = ${rString(a.gradientDirection)}`);
  if (a.gradient && a.gradientLength !== 2) args.push(`gradient_length = ${num(a.gradientLength)}`);
  if (a.expand !== 0) args.push(`expand = ${num(a.expand)}`);
  if (below) args.push("to_bottom = TRUE");
  return `add_highlight(${args.join(", ")})`;
}

function balanceCall(source, a, below = false) {
  const args = [`node = ${nodeExpr(source, a.node)}`];
  if (a.fill !== "steelblue") args.push(`fill_color = ${color(a.fill)}`);
  if (a.border !== "white") args.push(`border_color = ${color(a.border)}`);
  if (a.alpha !== 0.5) args.push(`alpha = ${num(a.alpha)}`);
  if (a.border != null && a.linewidth != null && a.linewidth !== 0.5) args.push(`linewidth = ${num(a.linewidth)}`);
  if (a.border != null && a.linetype && a.linetype !== "solid") args.push(`linetype = ${rString(a.linetype)}`);
  if (a.extend !== 0) args.push(`extend = ${num(a.extend)}`);
  if (a.extendto != null) args.push(`extendto = ${num(a.extendto)}`);
  if (a.expand !== 0) args.push(`expand = ${num(a.expand)}`);
  if (below) args.push("to_bottom = TRUE");
  return `add_balance_highlight(${args.join(", ")})`;
}

function labelCall(source, a, font) {
  const args = a.nodes.length === 1 ? [`node = ${nodeExpr(source, a.nodes[0])}`] : [`begin = ${nodeExpr(source, a.nodes[0])}`, `end = ${nodeExpr(source, a.nodes[1])}`];
  args.push(`label = ${rString(a.label)}`);
  if (!isBlack(a.color) && !(a.autoColor && font?.color && sameHex(a.color, font.color))) args.push(`color = ${color(a.color)}`);
  if (a.barColor != null) args.push(`bar_color = ${color(a.barColor)}`);
  if (a.linewidth != null && a.linewidth !== 0.5) args.push(`linewidth = ${num(a.linewidth)}`);
  if (a.barOffset !== 0) args.push(`bar_offset = ${num(a.barOffset)}`);
  if (a.labelOffset !== 0) args.push(`label_offset = ${num(a.labelOffset)}`);
  if (a.extend !== 0) args.push(`extend = ${num(a.extend)}`);
  if (a.align) args.push("align = TRUE");
  if (a.angle !== 0) args.push(`angle = ${a.angle === "auto" ? '"auto"' : num(a.angle)}`);
  if (a.fontsize !== "auto") args.push(`fontsize = ${num(a.fontsize)}`);
  args.push(...fontArgs(a));
  if (a.hjust != null) args.push(`hjust = ${num(a.hjust)}`);
  if (a.vjust != null) args.push(`vjust = ${num(a.vjust)}`);
  if (a.box) args.push("label_box = TRUE");
  if (a.box && !isWhite(a.boxFill)) args.push(`fill_color = ${color(a.boxFill)}`);
  return `add_clade_label(${args.join(", ")})`;
}

const rSym = (name) => (/^[A-Za-z.][\w.]*$/.test(name) && !/^\.\d/.test(name) ? name : `\`${name.replace(/`/g, "\\`")}\``);

// A palette is a name, a colour vector (gradient stops or ordered colours) or a named colour vector (colour by level).
function paletteExpr(palette) {
  if (Array.isArray(palette)) return `c(${palette.map(rString).join(", ")})`;
  if (typeof palette === "object") return `c(${Object.entries(palette).map(([k, v]) => `${rString(k)} = ${rString(v)}`).join(", ")})`;
  return rString(palette);
}

function paletteArgs(spec) {
  const args = [];
  if (spec.palette != null) args.push(`palette = ${paletteExpr(spec.palette)}`);
  if (spec.naColor) args.push(`na_color = ${rString(spec.naColor)}`);
  return args;
}

// The data mapping of the fill of collapsed clades: one spec for all clades, or one entry (NULL for none) per clade.
function fillByArg(specs) {
  const entry = (spec) => {
    if (!spec) return "NULL";
    const parts = [`column = ${rString(spec.field)}`];
    if (spec.from === "node") parts.push('from = "node"');
    if (spec.summary && spec.summary !== "mean") parts.push(`summary = ${rString(spec.summary)}`);
    parts.push(...paletteArgs(spec));
    return parts.length === 1 ? rString(spec.field) : `list(${parts.join(", ")})`;
  };
  const same = specs.every((sp) => sp && JSON.stringify(sp) === JSON.stringify(specs[0]));
  return same ? entry(specs[0]) : `list(${specs.map(entry).join(", ")})`;
}

function colorByArgs(spec) {
  return [`color = ${rSym(spec.field)}`, ...paletteArgs(spec)];
}

function colorArg(st) {
  if (st.colorBy) return colorByArgs(st.colorBy);
  if (st.mapped) return [`color = ${st.color}`];
  return isBlack(st.color) ? [] : [`color = ${rString(st.color)}`];
}

// font_family / bold / italic of a text layer; only settings the layer itself makes are written.
function fontArgs(st) {
  const args = [];
  if (st.family) args.push(`font_family = ${rString(st.family)}`);
  if (st.bold != null) args.push(`bold = ${st.bold ? "TRUE" : "FALSE"}`);
  if (st.italic != null) args.push(`italic = ${st.italic ? "TRUE" : "FALSE"}`);
  return args;
}

// An automatic colour that is the global text colour is left to adjust_font().
const textColorArg = (st, font) => (st.autoColor && font?.color && !st.mapped && !st.colorBy && sameHex(st.color, font.color) ? [] : colorArg(st));

// adjust_tree_rotation(): a clockwise rotation in degrees, then a mirror.
function orientCall(o) {
  const args = [];
  if (o?.angle && o.angle % 360 !== 0) args.push(`angle = ${num(o.angle % 360)}`);
  if (o?.mirror && o.mirror !== "none") args.push(`mirror = ${rString(o.mirror)}`);
  return args.length ? `adjust_tree_rotation(${args.join(", ")})` : null;
}

function fontCall(font) {
  const args = [];
  if (font?.family && font.family !== "sans") args.push(`family = ${rString(font.family)}`);
  if (font?.size != null && font.size !== "auto") args.push(`fontsize = ${num(font.size)}`);
  if (font?.color) args.push(`color = ${rString(font.color)}`);
  if (font?.bold) args.push("bold = TRUE");
  if (font?.italic) args.push("italic = TRUE");
  return args.length ? `adjust_font(${args.join(", ")})` : null;
}

// data = of a point or label layer drawing only some of its nodes: its R code when it came from R, else the nodes.
function subsetArg(source, st) {
  if (st.codeData) return [`data = ${st.codeData}`];
  if (!st.nodes) return [];
  return [`data = filter_rows(node %in% c(${st.nodes.map((ref) => nodeExpr(source, ref)).join(", ")}))`];
}

function pointCall(fn, st, source) {
  const args = [];
  if (st.size !== "auto") args.push(`size = ${num(st.size)}`);
  args.push(...colorArg(st));
  if (st.shape !== 16) args.push(`shape = ${SHAPES[st.shape] ? rString(SHAPES[st.shape]) : num(st.shape)}`);
  args.push(...subsetArg(source, st));
  return `${fn}(${args.join(", ")})`;
}

// Legend titles of an outer annotation layer (heatmap / tile value, bar / point colour and size columns).
function extraFields(l) {
  const st = l.params ?? {};
  if (l.type === "node_pie") return st.legend === false ? [] : [st.category ?? "category"];
  if (!l.type?.startsWith("extra_") || st.legend === false) return [];
  if (isBar(l.type) || l.type === "extra_point") return [st.colorField, st.sizeField].filter(Boolean);
  if (l.type === "extra_line") return [st.colorField].filter(Boolean);
  if (l.type === "extra_boxplot") return [st.fillField ?? st.value ?? "boxplot"].filter(Boolean);
  if (l.type === "extra_violin") return [st.fillField ?? st.value ?? "violin"].filter(Boolean);
  if (l.type === "extra_ridge") return [st.fillField ?? st.value ?? "ridge"].filter(Boolean);
  if (st.columns?.length) return [st.columns.length === 1 ? st.columns[0] : "value"];
  return st.value ? [st.value] : [];
}

function mappedFields(branch, layers) {
  const fields = [branch?.colorBy?.field, ...layers.filter((l) => l.visible !== false).flatMap((l) => [l.params?.colorBy?.field, ...extraFields(l)])];
  return [...new Set(fields.filter(Boolean))];
}

function textBoxArgs(st) {
  const args = [];
  if (st.box) {
    args.push("label_box = TRUE");
    if (st.boxFillEnabled === false) args.push('fill_color = "transparent"');
    else if (!isWhite(st.boxFill)) args.push(`fill_color = ${color(st.boxFill)}`);
    if (st.boxBorder === false) args.push("border = FALSE");
    if (st.boxBorderColor) args.push(`border_color = ${rString(st.boxBorderColor)}`);
    if (st.boxLinewidth != null && st.boxLinewidth !== 0.25) args.push(`border_linewidth = ${num(st.boxLinewidth)}`);
  }
  if (st.alpha != null && st.alpha !== 1) args.push(`alpha = ${num(st.alpha)}`);
  return args;
}

// add_annotation_text(label =, data =): the label is a constant string or an annotation column, data selects the nodes.
function annotationTextCall(source, st, font) {
  const label =
    st.codeLabel ??
    (st.source === "node" ? "node" : st.source === "label" ? "label" : st.source === "field" ? rSym(st.field) : st.source === "annotation" ? rSym(rAnnotationName(st.annotation)) : rString(st.text));
  const ids = st.nodes.map((ref) => nodeExpr(source, ref));
  const data =
    st.codeData ??
    (st.scope === "tips" ? "filter_rows(isTip)" : st.scope === "internal" ? "filter_rows(!isTip)" : st.scope === "nodes" ? `filter_rows(node %in% c(${ids.join(", ")}))` : null);
  const args = [`label = ${label}`];
  if (data) args.push(`data = ${data}`);
  if (st.fontsize !== "auto") args.push(`fontsize = ${num(st.fontsize)}`);
  args.push(...fontArgs(st), ...textColorArg(st, font));
  if (st.hjust !== 0.5) args.push(`hjust = ${num(st.hjust)}`);
  if (st.vjust !== 0.5) args.push(`vjust = ${num(st.vjust)}`);
  args.push(...textBoxArgs(st));
  if (st.source === "annotation") {
    args.push(`digits = ${st.digits ?? ANNOTATION_FORMAT.digits}`);
    for (const key of ["left", "right", "sep"]) if ((st[key] ?? ANNOTATION_FORMAT[key]) !== ANNOTATION_FORMAT[key]) args.push(`${key} = ${rString(st[key])}`);
  } else if (st.codeFormat) args.push(st.codeFormat);
  return `add_annotation_text(${args.join(", ")})`;
}

// add_node_range(range =): the interval column comes from the tree's annotations (a pair of numbers per node).
function nodeRangeCall(st) {
  const args = [`range = ${rSym(st.range)}`];
  if (st.center !== "auto") args.push(`center = ${rString(st.center)}`);
  if (st.colorBy) args.push(...colorByArgs(st.colorBy));
  else if (String(st.color).toUpperCase() !== "#0072B2") args.push(`color = ${st.mapped ? st.color : rString(st.color)}`);
  if (st.linewidth !== 1) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.alpha !== 0.5) args.push(`alpha = ${num(st.alpha)}`);
  return `add_node_range(${args.join(", ")})`;
}

// add_link(begin =, end =): one curve per pair; `direction` only applies to the polar layouts.
function linkCall(source, st, layout) {
  const ends = (i) => st.pairs.map((pair) => nodeExpr(source, pair[i]));
  const list = (items) => (items.length === 1 ? items[0] : `c(${items.join(", ")})`);
  const args = [`begin = ${list(ends(0))}`, `end = ${list(ends(1))}`];
  if (st.curve !== 0.5) args.push(`curve = ${num(st.curve)}`);
  if (st.smooth !== 1) args.push(`smooth = ${num(st.smooth)}`);
  if (isPolar(layout) && st.direction !== "auto") args.push(`direction = ${rString(st.direction)}`);
  if (!isBlack(st.color)) args.push(`color = ${rString(st.color)}`);
  if (st.linewidth !== 0.5) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.alpha !== 1) args.push(`alpha = ${num(st.alpha)}`);
  if (st.linetype !== "solid") args.push(`type = ${rString(st.linetype)}`);
  return `add_link(${args.join(", ")})`;
}

function tipLabelCall(st, font, source) {
  const args = [];
  if (st.fontsize !== "auto") args.push(`fontsize = ${num(st.fontsize)}`);
  args.push(...fontArgs(st), ...textColorArg(st, font));
  if (st.hjust != null) args.push(`hjust = ${num(st.hjust)}`);
  if (st.vjust != null) args.push(`vjust = ${num(st.vjust)}`);
  if (st.align) args.push("align = TRUE");
  args.push(...textBoxArgs(st), ...subsetArg(source, st));
  return `add_tip_labels(${args.join(", ")})`;
}

function tipPointLinesCall(st, labels) {
  const args = [];
  if (st.linetype !== "dotted") args.push(`type = ${rString(st.linetype)}`);
  if (st.linewidth !== "auto") args.push(`linewidth = ${num(st.linewidth)}`);
  if (!(st.inherit && labels)) args.push(...colorArg(st));
  return `add_tip_point_lines(${args.join(", ")})`;
}

function nodeLabelsCall(st, font, source) {
  const args = [];
  if (st.fontsize !== "auto") args.push(`fontsize = ${num(st.fontsize)}`);
  args.push(...fontArgs(st), ...textColorArg(st, font));
  if (st.hjust !== 1) args.push(`hjust = ${num(st.hjust)}`);
  if (st.vjust != null && st.vjust !== 0.5) args.push(`vjust = ${num(st.vjust)}`);
  args.push(...textBoxArgs(st), ...subsetArg(source, st));
  return `add_node_labels(${args.join(", ")})`;
}

function branchLengthsCall(st, font) {
  const args = [];
  if (st.digits !== 3) args.push(`digits = ${num(st.digits)}`);
  if (st.fontsize !== "auto") args.push(`fontsize = ${num(st.fontsize)}`);
  args.push(...fontArgs(st), ...textColorArg(st, font));
  if (st.vjust !== -0.3) args.push(`vjust = ${num(st.vjust)}`);
  return `add_branch_lengths(${args.join(", ")})`;
}

function rootEdgeCall(st) {
  const args = [`rootedge = ${num(st.rootedge)}`];
  if (!isBlack(st.color)) args.push(`color = ${rString(st.color)}`);
  if (st.linewidth !== "auto") args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.linetype !== "solid") args.push(`type = ${rString(st.linetype)}`);
  if (st.alpha !== 1) args.push(`alpha = ${num(st.alpha)}`);
  if (st.lineend !== "round") args.push(`lineend = ${rString(st.lineend)}`);
  return `add_root_edge(${args.join(", ")})`;
}

// R's defaults for add_scale_grid(); only settings that differ are written. The grid sits below every layer in R
// unless `to_bottom = FALSE`, which is what a grid above the tree needs.
function scaleGridCall(st, layout, below) {
  const args = [];
  if (Array.isArray(st.position) && st.position.length) args.push(`position = ${st.position.length === 1 ? num(st.position[0]) : `c(${st.position.map(num).join(", ")})`}`);
  if (Number.isFinite(st.interval) && st.interval > 0) args.push(`interval = ${num(st.interval)}`);
  if (st.labels === false) args.push("labels = FALSE");
  else if (Array.isArray(st.labels)) args.push(`labels = c(${st.labels.map((l) => rString(String(l))).join(", ")})`);
  if (st.extent !== "tree") args.push(`extent = ${rString(st.extent)}`);
  if (!sameHex(st.color, "#CCCCCC")) args.push(`color = ${rString(st.color)}`);
  if (st.linewidth !== 0.5) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.linetype !== "dashed") args.push(`linetype = ${rString(st.linetype)}`);
  if (st.alpha !== 0.8) args.push(`alpha = ${num(st.alpha)}`);
  if (st.labelPosition && scaleGridSides(layout).includes(st.labelPosition) && st.labelPosition !== scaleGridDefaultSide(layout)) args.push(`label_position = ${rString(st.labelPosition)}`);
  if (st.fontsize !== 6) args.push(`fontsize = ${num(st.fontsize)}`);
  args.push(...fontArgs(st));
  if (!sameHex(st.labelColor, "#666666")) args.push(`label_color = ${rString(st.labelColor)}`);
  if (Number.isFinite(st.labelOffsetX) && st.labelOffsetX !== 0) args.push(`label_offset_x = ${num(st.labelOffsetX)}`);
  if (Number.isFinite(st.labelOffsetY) && st.labelOffsetY !== 0) args.push(`label_offset_y = ${num(st.labelOffsetY)}`);
  if (st.time && st.time !== "auto") args.push(`time = ${rString(st.time)}`);
  if (Number.isFinite(st.reference)) args.push(`reference = ${num(st.reference)}`);
  if (st.reverse) args.push("reverse = TRUE");
  if (st.unit) args.push(`unit = ${rString(st.unit)}`);
  if (!below) args.push("to_bottom = FALSE");
  return `add_scale_grid(${args.join(", ")})`;
}

// add_scale_bar(): needs the branch lengths of the tree, so it is left out when another branch-length mode is drawn.
function scaleBarCall(st, font) {
  const args = [];
  if (Number.isFinite(st.length)) args.push(`length = ${num(st.length)}`);
  if (SCALE_BAR_POSITIONS.includes(st.position) && st.position !== "bottom_left") args.push(`position = ${rString(st.position)}`);
  if (st.unit) args.push(`unit = ${rString(st.unit)}`);
  args.push(...textColorArg(st, font));
  if (st.linewidth !== 0.5) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.fontsize !== "auto") args.push(`fontsize = ${num(st.fontsize)}`);
  args.push(...fontArgs(st));
  return `add_scale_bar(${args.join(", ")})`;
}

const branchLengthArg = (bl) => (!bl || bl.mode === "tree" ? "" : bl.mode === "none" ? `, branch.length = "none"` : bl.mode === "fixed" ? `, branch.length = ${num(bl.value)}` : bl.mode === "column" ? `, branch.length = ${rString(bl.value)}` : "");

// A tree object derived from the view it was taken from: adjust_prune() for a subtree, remove_tip() or remove_clade() after a removal.
// `parent`/`sub` (and `parent2`/`sub2` ... for subtrees of subtrees) are the objects the code defines.
function subtreeLines(source, notes, depth = 0) {
  const p = source.parent;
  const mark = depth ? String(depth + 1) : "";
  const lines = p.source.kind === "subtree" ? subtreeLines(p.source, notes, depth + 1) : treeLines(p.source);
  const input = p.source.kind === "widget" && p.source.expr ? p.source.expr : "tree";
  const start = p.source.kind === "subtree" ? `sub${depth + 2}` : `taijitree(${input}${branchLengthArg(p.branchLength)})`;
  const data = p.data?.name ? [`add_extra_data(${[readTarget(p.data, notes).expr, ...dataArgs(p.data, false)].join(", ")})`] : p.source.kind === "widget" && p.source.data ? [`add_extra_data(${p.source.data})`] : [];
  const stages = [start, ...data, ...topologyCalls(p.source, p.rotations)];
  if (lines.at(-1) !== "" && lines.length) lines.push("");
  lines.push(stages.length === 1 ? `parent${mark} <- ${stages[0]}` : `parent${mark} <- ${stages[0]} |>\n${stages.slice(1).map((c) => `  ${c}`).join(" |>\n")}`);
  lines.push(source.removal ? `sub${mark} <- parent${mark} |>\n  ${removalCall(source.removal)}` : `sub${mark} <- adjust_prune(parent${mark}, ${selectArgs(p.source, [source.ref])}${source.keepCollapse === false ? ", keep_collapse = FALSE" : ""})`);
  return lines;
}

// The R column of a field reference: a table joined after others may have clashing columns renamed (config.js
// joinsConfig()). A reference whose table is not joined (removed, or its key fails) has no column: null.
function rField(cfg, ref) {
  if (!ref?.field) return null;
  if (ref.data == null) return ref.field;
  const j = cfg.joins.find((x) => x.id === ref.data);
  return j ? (j.fields?.[ref.field] ?? ref.field) : null;
}

// The configuration with every field reference written as its R column; references without one are dropped with a note.
// Legend settings follow the renamed columns, and a renamed column keeps its Studio title.
function inRColumns(config, notes) {
  const migrated = migrateConfig(config, { extraLayers: false });
  const cfg = { ...migrated, joins: migrated.joins ?? (migrated.data?.name ? [migrated.data] : []) };
  const renamed = new Map();
  const to = (ref) => {
    if (!ref) return ref;
    const field = rField(cfg, ref);
    if (field == null) {
      notes.push("mapping");
      return null;
    }
    if (field !== ref.field) renamed.set(field, ref.field);
    return { ...ref, field };
  };
  const branch = cfg.branch?.colorBy ? { ...cfg.branch, colorBy: to(cfg.branch.colorBy) } : cfg.branch;
  if (branch?.colorBy === null) branch.numeric = false;
  const layers = (cfg.layers ?? []).flatMap((l) => {
    const p = l.params;
    if (!p) return [l];
    const params = { ...p };
    if (p.colorBy) {
      params.colorBy = to(p.colorBy);
      if (!params.colorBy) params.mapped = false;
    }
    if (l.type === "annotation_text" && p.source === "field" && !p.codeLabel) {
      const ref = to({ data: p.data ?? null, field: p.field });
      if (!ref) return [];
      params.field = ref.field;
    }
    return [{ ...l, params }];
  });
  const wedgeColors = cfg.wedgeColors?.map((w) => (w.fillBy ? { ...w, fillBy: to(w.fillBy) } : w));
  let legend = cfg.legend;
  if (legend && renamed.size) {
    const titles = { ...legend.titles };
    for (const [r, f] of renamed) titles[r] = legend.titles?.[f] ?? f;
    const has = (list, r) => list?.includes(renamed.get(r));
    const alias = (list) => [...(list ?? []), ...[...renamed.keys()].filter((r) => has(list, r))];
    legend = { ...legend, titles, hidden: alias(legend.hidden), shown: alias(legend.shown), crowded: alias(legend.crowded), order: (legend.order ?? []).flatMap((f) => [f, ...[...renamed].filter(([, s]) => s === f).map(([r]) => r)]) };
  }
  return { ...cfg, branch, layers, ...(wedgeColors ? { wedgeColors } : {}), legend };
}

// add_extra_data() of the tables the field references read, in join order; a table an outer layer reads too is read once.
function joinCalls(cfg, tables, notes) {
  return cfg.joins.map((d) => {
    const target = tables.get(d.id)?.expr ?? d.expr ?? readTarget(d, notes)?.expr;
    if (!target) return null;
    const args = [target, ...dataArgs(d, tables.has(d.id) || !!d.expr)];
    if (d.suffix) args.push(`suffix = c(".tree", ${rString(d.suffix)})`);
    return `add_extra_data(${args.join(", ")})`;
  }).filter(Boolean);
}

export function generateR(config) {
  const notes = [];
  const cfg = inRColumns(config, notes);
  const { source, layout, collapse } = cfg;
  const args = source.ladderize ? (source.right ? ["right = TRUE"] : []) : ["ladderize = FALSE"];
  if (layout === "fan" && cfg.openAngle !== 15) args.push(`open_angle = ${cfg.openAngle}`);
  if (cfg.lineWidth != null && cfg.lineWidth !== "auto") args.push(`linewidth = ${num(cfg.lineWidth)}`);
  const line = cfg.branchLine ?? {};
  if (line.lineend && line.lineend !== "round") args.push(`lineend = ${rString(line.lineend)}`);
  const subtree = source.kind === "subtree";
  const lines = ["library(taijitree)", "", ...(subtree ? [...subtreeLines(source, notes), "tree <- sub$tree"] : treeLines(source))];
  const topology = topologyCalls(source, cfg.rotations);
  // IDs the R code would not give by itself, and nested clades, which `collapse_nodes` cannot hold.
  const listed = (collapse.clades ?? []).filter((c) => c.collapsed);
  if (listed.length > collapse.nodes.length || listed.some((c, i) => c.id !== `Clade_${i + 1}`)) {
    if (source.kind === "widget") notes.push("cladeIds");
    else topology.push(`adjust_collapse(tips = list(${listed.map((c) => `${rString(c.id)} = c(${rString(c.ref[0])}, ${rString(c.ref[1])})`).join(", ")}))`);
  }
  const collapseLines = [];

  if (collapse.nodes.length === 0) {
    args.push("show_all_tip = TRUE");
  } else if (source.kind === "widget") {
    collapseLines.push(`collapse_nodes <- ${wrapNumbers(collapse.nodes)}`);
    args.push("collapse_nodes = collapse_nodes");
  } else {
    const pairs = collapse.nodes.map(([a, b]) => `  c(${rString(a)}, ${rString(b)})`);
    collapseLines.push(`collapse_tips <- list(\n${pairs.join(",\n")}\n)`);
    collapseLines.push("collapse_nodes <- vapply(collapse_tips, function(tips) ape::getMRCA(tree, tips), numeric(1))");
    args.push("collapse_nodes = collapse_nodes");
  }
  // Without topology edits the collapse lines come first; after them they follow the edited tree.
  if (!topology.length) lines.push(...collapseLines);

  if (collapse.shape !== "max") {
    if (layout === "rectangular") args.push(`collapse_shape = ${rString(collapse.shape)}`);
    else notes.push("shape");
  }
  if (collapse.isosceles) {
    if (layout !== "ape") args.push("collapse_isosceles = TRUE");
    else notes.push("isosceles");
  }
  const ws = collapse.style;
  if (ws && collapse.nodes.length) {
    // A clade of its own colours (cfg.wedgeColors) turns the colour into one value per collapsed clade, in collapse_nodes order.
    const own = new Map((cfg.wedgeColors ?? []).map((w) => [JSON.stringify(w.ref), w]));
    const ownOf = (ref) => own.get(JSON.stringify(ref));
    const colorArg = (values, base) => {
      if (values.every((c) => c.toUpperCase() === base)) return null;
      return values.every((c) => c === values[0]) ? rString(values[0]) : `c(${values.map(rString).join(", ")})`;
    };
    // The fill is the colours of the tips unless a clade or the shared setting fixes a colour (NA leaves a clade to the mapping or the tips).
    const fills = collapse.nodes.map((ref) => ownOf(ref)?.fill ?? collapse.styleExplicit?.fill ?? null);
    if (fills.some(Boolean)) args.push(`collapse_fill_color = ${fills.every((c) => c === fills[0]) ? rString(fills[0]) : `c(${fills.map((c) => (c ? rString(c) : "NA")).join(", ")})`}`);
    const specs = collapse.nodes.map((ref) => ownOf(ref)?.fillBy ?? null);
    if (specs.some(Boolean)) args.push(`collapse_fill_by = ${fillByArg(specs)}`);
    const border = colorArg(collapse.nodes.map((ref) => ownOf(ref)?.border ?? ws.border), WEDGE_DEFAULT.border);
    if (border) args.push(`collapse_border_color = ${border}`);
    if (ws.alpha !== WEDGE_DEFAULT.alpha) args.push(`collapse_alpha = ${num(ws.alpha)}`);
  }
  if (collapse.height.rows != null || collapse.height.rel !== 1) notes.push("height");

  const input = source.kind === "widget" && source.expr ? source.expr : "tree";
  const branch = cfg.branch;
  if (branch?.colorBy) {
    args.unshift(...colorByArgs(branch.colorBy));
    if (branch.numeric && !branchContinuous(cfg)) args.push("continuous = FALSE");
    if (branch.colorBy.dominant && !branch.numeric) args.push("internal_dominant_color = TRUE");
  }
  else if (branch?.color) { if (!isBlack(branch.color)) args.unshift(`color = ${rString(branch.color)}`); }
  else if (source.color) args.unshift(`color = ${source.color}`);
  else if (cfg.theme?.fgcolor && cfg.theme.fgcolor.toUpperCase() !== "#000000") args.unshift(`color = ${rString(cfg.theme.fgcolor)}`);
  const stack = (cfg.layers ?? []).filter((l) => l.visible !== false);
  const tables = extraTables(cfg, stack, lines, notes);
  const data = [...(source.kind === "widget" && source.data ? [`add_extra_data(${source.data})`] : []), ...joinCalls(cfg, tables, notes)].map((c) => `  ${c} |>`);
  const at = treeIndex(stack);
  const extraErrors = new Set(cfg.extraErrors ?? []);
  const labelsAbove = (i) => stack.slice(0, i).some((o) => o.type === "tip_labels");
  const callOf = (l, i) => {
    const st = l.params;
    switch (l.type) {
      case "highlight":
        return highlightCall(source, st, i < at);
      case "balance_highlight":
        return balanceCall(source, st, i < at);
      case "tip_points":
        return pointCall("add_tip_points", st, source);
      case "node_points":
        return pointCall("add_node_points", st, source);
      case "root_point":
        return pointCall("add_root_point", st);
      case "tip_labels":
        return tipLabelCall(st, cfg.font, source);
      case "link":
        return st.pairs.length ? linkCall(source, st, layout) : null;
      case "node_range":
        if (!st.range || rangeUnavailable(layout, cfg.branchLength)) {
          notes.push("nodeRange");
          return null;
        }
        return nodeRangeCall(st);
      case "annotation_text":
        if (st.scope === "nodes" && !st.nodes.length && !st.codeData) return null;
        if (st.source === "annotation" && !st.annotation) return null;
        return annotationTextCall(source, st, cfg.font);
      case "tip_point_lines":
        return tipPointLinesCall(st, labelsAbove(i));
      case "node_labels":
        return nodeLabelsCall(st, cfg.font, source);
      case "branch_lengths":
        if (BRANCH_LENGTH_LAYOUTS.includes(layout)) return branchLengthsCall(st, cfg.font);
        notes.push("branchLengths");
        return null;
      case "root_edge":
        if (ROOT_EDGE_LAYOUTS.includes(layout) && rootEdgeLength(st)) return rootEdgeCall(st);
        notes.push("rootEdge");
        return null;
      case "scale_grid":
        if (SCALE_GRID_LAYOUTS.includes(layout) && resolveTimeSpec(st, { native: !cfg.branchLength || cfg.branchLength.mode === "tree", detected: !!cfg.timeTree, depth: 1 }).ok) return scaleGridCall(st, layout, i < at);
        notes.push("scaleGrid");
        return null;
      case "scale_bar":
        if (!cfg.branchLength || cfg.branchLength.mode === "tree") return scaleBarCall(st, cfg.font);
        notes.push("scaleBar");
        return null;
      case "clade_label":
        if (UNROOTED_R.includes(layout) || st.hidden) {
          notes.push("label");
          return null;
        }
        return labelCall(source, st, cfg.font);
      case "extra_heatmap":
      case "extra_tile":
      case "extra_absolute_bar":
      case "extra_relative_bar":
      case "extra_point":
      case "extra_line":
      case "extra_boxplot":
      case "extra_violin":
      case "extra_ridge":
        if ((l.type === "extra_ridge" && ridgePlacement(layout, st) === "panel" ? !UNROOTED_R.includes(layout) : !EXTRA_LAYOUTS.includes(layout)) || extraErrors.has(l.id)) {
          notes.push("extra");
          return null;
        }
        return extraCall(l, tables);
      case "node_pie":
        if (extraErrors.has(l.id) || st.data == null) {
          notes.push("pie");
          return null;
        }
        return pieCall(st, tables);
      default:
        return null;
    }
  };
  // A layer below the tree is written with to_bottom right after the tree, nearest layer first, so that each lands under the previous one.
  const below = stack.slice(0, at).map((l, i) => [l, i]).reverse();
  const above = stack.slice(at + 1).map((l, i) => [l, at + 1 + i]);
  const theme = cfg.theme ?? {};
  const themeArgs = [];
  if (theme.preset && theme.preset !== "void") themeArgs.push(rString(theme.preset));
  if (theme.bgcolor && theme.bgcolor.toUpperCase() !== "#FFFFFF") themeArgs.push(`bgcolor = ${rString(theme.bgcolor)}`);
  if (theme.fgcolor && theme.fgcolor.toUpperCase() !== "#000000") themeArgs.push(`fgcolor = ${rString(theme.fgcolor)}`);
  if (theme.fontsize != null && theme.fontsize !== 7) themeArgs.push(`fontsize = ${num(theme.fontsize)}`);
  if (theme.fgcolor && theme.fgcolor.toUpperCase() !== "#000000" && (branch?.colorBy || stack.some(l => l.params?.colorBy))) {
    themeArgs.push(`legend.text = ggplot2::element_text(colour = ${rString(theme.fgcolor)})`, `legend.title = ggplot2::element_text(colour = ${rString(theme.fgcolor)})`, `legend.background = ggplot2::element_rect(fill = ${rString(theme.bgcolor)}, colour = NA)`, `legend.key = ggplot2::element_rect(fill = ${rString(theme.bgcolor)}, colour = NA)`);
  }
  if (theme.preset !== "void" && theme.preset && !AXIS_LAYOUTS.includes(layout)) notes.push("theme");
  const panel = cfg.panel;
  const sizeCall = panel ? `adjust_size(width = ${panel.width ?? "NA"}, height = ${panel.height ?? "NA"}${panel.unit && panel.unit !== "mm" ? `, unit = ${rString(panel.unit)}` : ""})` : null;
  const layers = [...(sizeCall ? [sizeCall] : []), ...(themeArgs.length ? [`adjust_tree_theme(${themeArgs.join(", ")})`] : []), ...(fontCall(cfg.font) ? [fontCall(cfg.font)] : []), ...(orientCall(cfg.orientation) ? [orientCall(cfg.orientation)] : []), ...(line.linetype && line.linetype !== "solid" ? [`adjust_branch_line(type = ${rString(line.linetype)})`] : []), ...localStyleCalls(cfg, layout, notes, tables), ...below, ...above].map((entry) => (typeof entry === "string" ? entry : callOf(entry[0], entry[1]))).filter(Boolean);
  const legend = cfg.legend;
  if (legend && (branch?.colorBy || stack.some((l) => l.params?.colorBy || extraFields(l).length))) {
    const style = legend.titleStyle ?? {};
    const styleArgs = [];
    if (style.fontsize) styleArgs.push(`fontsize = ${num(style.fontsize)}`);
    if (style.face && style.face !== "bold") styleArgs.push(`face = ${rString(style.face)}`);
    if (style.color) styleArgs.push(`color = ${rString(style.color)}`);
    const fields = mappedFields(branch, stack);
    // Show / order first: they find the legend by the variable name, which the titles below replace.
    // A legend of many categories that Studio hides by default is hidden in R by name; one shown by hand is written as
    // shown so that reading the code back keeps it on.
    const hidden = fields.filter((f) => legend.hidden?.includes(f) || (legend.crowded?.includes(f) && !legend.shown?.includes(f)));
    for (const f of hidden) layers.push(`adjust_legend_guide(${rString(f)}, show = FALSE)`);
    for (const f of fields.filter((f) => legend.crowded?.includes(f) && legend.shown?.includes(f) && !hidden.includes(f))) layers.push(`adjust_legend_guide(${rString(f)})`);
    if (legend.order?.length) {
      const shown = [...legend.order.filter((f) => fields.includes(f)), ...fields.filter((f) => !legend.order.includes(f))].filter((f) => !hidden.includes(f));
      shown.forEach((f, k) => layers.push(`adjust_legend_guide(${rString(f)}, order = ${k + 1})`));
    }
    const titled = fields.filter((f) => legend.titles?.[f]);
    for (const f of titled) layers.push(`adjust_legend_title(${[rString(legend.titles[f]), ...styleArgs, `field = ${rString(f)}`].join(", ")})`);
    if (!titled.length && styleArgs.length) layers.push(`adjust_legend_title(${styleArgs.join(", ")})`);
    const shift = [];
    if (legend.relative?.some((x) => x !== 0)) shift.push(`relative = c(${legend.relative.map(num).join(", ")})`);
    if (legend.hjust) shift.push(`hjust = ${num(legend.hjust)}`);
    if (legend.vjust) shift.push(`vjust = ${num(legend.vjust)}`);
    if (legend.position !== "right" || shift.length) layers.push(`adjust_legend_position(${[rString(legend.position), ...shift].join(", ")})`);
    const look = [];
    if (legend.textSize) look.push(`text_size = ${num(legend.textSize)}`);
    if (legend.spacing != null) look.push(`spacing = ${num(legend.spacing)}`);
    if (look.length) layers.push(`adjust_legend_style(${look.join(", ")})`);
  }
  const calls = [`${LAYOUT_FN[layout]}(${args.join(", ")})`, ...layers].map((c) => `  ${c}`);
  if (lines.at(-1) !== "") lines.push("");
  const start = subtree ? "sub" : `taijitree(${input}${branchLengthArg(cfg.branchLength)})`;
  if (topology.length) {
    lines.push(`tj <- ${start} |>`, ...data, topology.map((c) => `  ${c}`).join(" |>\n"));
    if (source.kind !== "widget") lines.push("tree <- tj$tree");
    lines.push(...collapseLines, "", "tj |>", calls.join(" |>\n"));
  } else lines.push(`${start} |>`, ...data, calls.join(" |>\n"));
  return { code: lines.join("\n") + "\n", notes: [...new Set(notes)] };
}

// Write the join key explicitly so R does not guess it again.
function dataArgs(d, fromObject = false) {
  if (!d?.name || !d.dataBy) return [];
  const out = d.treeBy === d.dataBy ? [`by = ${rString(d.dataBy)}`] : [`tree_by = ${rString(d.treeBy)}`, `data_by = ${rString(d.dataBy)}`];
  if (d.join && d.join !== "left") out.push(`join = ${rString(d.join)}`);
  if (d.sheet && !d.edited && !fromObject) out.push(`sheet = ${rString(d.sheet)}`);
  return out;
}

// ---- Peripheral layers ----

const SHAPE_NAMES = SHAPES;
const vec = (xs, f = rString) => (xs.length === 1 ? f(xs[0]) : `c(${xs.map(f).join(", ")})`);
const isBar = (type) => type === "extra_absolute_bar" || type === "extra_relative_bar";
const sameHex = (a, b) => String(a ?? "").toUpperCase() === String(b ?? "").toUpperCase();
const rName = (s) => /^[A-Za-z.][\w.]*$/.test(s) && !/^\.\d/.test(s);

// Column literals of embedded tables, keyed by the table's value array (unchanged between configurations).
const literalCache = new WeakMap();

const dirPrefix = (path) => path.replace(/[^/\\]*$/, "");

// Where R reads a data table from: the exported CSV of an edited table (next to the original file when its path is
// known), the file shipped in the package for example data, the path set by the user, else the file name as imported
// (relative to the working directory; the code notes say so). Null when the table has no file behind it.
function readTarget(d, notes) {
  const file = d.file ?? d.name;
  if (d.edited) {
    notes?.push("editedFiles");
    return { expr: rString((d.path ? dirPrefix(d.path) : "") + (d.editedFile ?? editedFileName(file))), format: "csv" };
  }
  if (d.builtin) return { expr: `system.file("extdata", ${rString(d.builtin)}, package = "taijitree")`, format: d.format ?? "csv" };
  if (d.path || file) {
    if (!d.path) notes?.push("dataPath");
    return { expr: rString(d.path || file), format: d.format };
  }
  return null;
}

// Origin of an external table in R: the object expression of the R widget, a file imported in Studio (absolute path, built-in package example or exported modified version), otherwise the table written as data.frame().
function tableSource(d, name, notes = null) {
  if (d.expr) return { expr: d.expr, lines: [] };
  const target = readTarget(d, notes);
  if (target?.format === "xlsx") return { expr: name, lines: [`${name} <- readxl::read_excel(${target.expr}${d.sheet ? `, sheet = ${rString(d.sheet)}` : ""})`] };
  if (target && ["csv", "tsv", "txt"].includes(target.format)) {
    return { expr: name, lines: [`${name} <- readr::${target.format === "csv" ? "read_csv" : "read_tsv"}(${target.expr}, show_col_types = FALSE)`] };
  }
  const literal = (c) => {
    if (literalCache.has(c.values) && !c.levels) return literalCache.get(c.values);
    const vals = c.values.map((x) => (x == null ? "NA" : c.type === "num" ? (Number.isFinite(x) ? String(x) : x > 0 ? "Inf" : x < 0 ? "-Inf" : "NaN") : c.type === "lgl" ? (x ? "TRUE" : "FALSE") : rString(String(x))));
    const v = `c(${vals.join(", ")})`;
    if (!c.levels) literalCache.set(c.values, v);
    return c.levels ? `factor(${v}, levels = c(${c.levels.map(rString).join(", ")}))` : v;
  };
  const cols = d.columns.map((c) => `  ${rName(c.name) ? c.name : rString(c.name)} = ${literal(c)}`);
  return { expr: name, lines: [`${name} <- data.frame(\n${cols.join(",\n")},\n  check.names = FALSE\n)`] };
}

function extraCall(l, tables) {
  const st = l.params;
  const args = [];
  if (st.data != null) {
    const t = tables.get(st.data);
    if (!t) return null;
    args.push(`data = ${t.expr}`);
    if (st.dataBy) args.push(`by = ${st.treeBy === st.dataBy ? rString(st.dataBy) : `c(${st.treeBy ?? "label"} = ${rString(st.dataBy)})`}`);
  }
  if (l.type === "extra_line") return lineCall(st, args);
  if (l.type === "extra_boxplot") return boxCall(st, args);
  if (l.type === "extra_violin") return violinCall(st, args);
  if (l.type === "extra_ridge") return ridgeCall(st, args);
  const value = () => `value = ${rSym(st.value)}`;
  if (l.type === "extra_heatmap" || l.type === "extra_tile") {
    if (st.columns?.length) args.push(`columns = ${vec(st.columns)}`);
    if (st.variable) args.push(`variable = ${rSym(st.variable)}`);
    if (st.value) args.push(value());
  } else {
    args.unshift(value());
    if (st.colorField) args.push(`color = ${rSym(st.colorField)}`);
    else if (!sameHex(st.color, isBar(l.type) ? EXTRA.barColor : EXTRA.pointColor)) args.push(`color = ${rString(st.color)}`);
  }
  if (l.type === "extra_absolute_bar" && st.position !== "stack") args.push(`position = ${rString(st.position)}`);
  if (l.type === "extra_point") {
    if (st.sizeField) args.push(`size = ${rSym(st.sizeField)}`);
    else if (st.size !== 1.5) args.push(`size = ${num(st.size)}`);
    if (st.sizeField && (st.sizeRange[0] !== 1 || st.sizeRange[1] !== 5)) args.push(`size_range = c(${num(st.sizeRange[0])}, ${num(st.sizeRange[1])})`);
    if (st.shape !== 16) args.push(`shape = ${SHAPE_NAMES[st.shape] ? rString(SHAPE_NAMES[st.shape]) : num(st.shape)}`);
  }
  if (st.palette != null) args.push(`palette = ${paletteExpr(st.palette)}`);
  if (st.limits && l.type !== "extra_tile") args.push(`limits = c(${num(st.limits[0])}, ${num(st.limits[1])})`);
  if (!sameHex(st.naColor, EXTRA.naColor)) args.push(`na_color = ${rString(st.naColor)}`);
  if (st.track != null) args.push(`track = ${num(st.track)}`);
  if (st.width != null) args.push(`width = ${num(st.width)}`);
  if (st.gap != null) args.push(`gap = ${num(st.gap)}`);
  if (l.type !== "extra_point") {
    if (st.borderColor) args.push(`border_color = ${rString(st.borderColor)}`);
    if (st.linewidth) args.push(`linewidth = ${num(st.linewidth)}`);
  }
  if (st.alpha !== 1) args.push(`alpha = ${num(st.alpha)}`);
  if ((l.type === "extra_heatmap" || l.type === "extra_tile") && st.showColnames === false) args.push("show_colnames = FALSE");
  if ((isBar(l.type) || l.type === "extra_point") && st.axis) args.push("axis = TRUE");
  if ((isBar(l.type) || l.type === "extra_point") && st.grid) args.push("grid = TRUE");
  if (st.legend === false) args.push("legend = FALSE");
  return `add_${l.type}(${args.join(", ")})`;
}

const paletteArg = (st) => (st.palette == null ? [] : [`palette = ${paletteExpr(st.palette)}`]);
const trackArgs = (st) => {
  const out = [];
  if (st.limits) out.push(`limits = c(${num(st.limits[0])}, ${num(st.limits[1])})`);
  if (st.track != null) out.push(`track = ${num(st.track)}`);
  if (st.width != null) out.push(`width = ${num(st.width)}`);
  if (st.gap != null) out.push(`gap = ${num(st.gap)}`);
  if (st.axis) out.push("axis = TRUE");
  if (st.grid) out.push("grid = TRUE");
  if (st.legend === false) out.push("legend = FALSE");
  return out;
};

// Every Studio setting of a ridge layer has its argument; defaults are left out.
function ridgeCall(st, args) {
  if (st.stats) {
    const keys = ["y", "density", "n"].filter((k) => st.stats[k]);
    args.push(`stats = c(${keys.map((k) => `${k} = ${rString(st.stats[k])}`).join(", ")})`);
  } else args.unshift(`value = ${rSym(st.value)}`);
  if (st.scale && st.scale !== "width") args.push(`scale = ${rString(st.scale)}`);
  if (!st.stats) {
    if (typeof st.bw === "number") args.push(`bw = ${num(st.bw)}`);
    else if (st.bw && st.bw !== "nrd0") args.push(`bw = ${rString(st.bw)}`);
    if (st.adjust != null && st.adjust !== 1) args.push(`adjust = ${num(st.adjust)}`);
    if (st.trim === false) args.push("trim = FALSE");
    if (st.points != null && st.points !== 128) args.push(`points = ${num(st.points)}`);
  }
  if (st.height != null && st.height !== 0.85) args.push(`height = ${num(st.height)}`);
  if (st.side && st.side !== "positive") args.push(`side = ${rString(st.side)}`);
  if (st.baseline === false) args.push("baseline = FALSE");
  if (st.drawQuantiles?.length) args.push(`draw_quantiles = ${vec(st.drawQuantiles, num)}`);
  if (st.fillField) args.push(`fill = ${rSym(st.fillField)}`);
  else if (!sameHex(st.fill, EXTRA.boxFill)) args.push(`fill = ${rString(st.fill)}`);
  if (st.colorField) args.push(`color = ${rSym(st.colorField)}`);
  else if (!sameHex(st.color, EXTRA.boxColor)) args.push(`color = ${rString(st.color)}`);
  args.push(...paletteArg(st));
  if (st.saturation != null && st.saturation !== 1) args.push(`saturation = ${num(st.saturation)}`);
  if (st.gradient && st.gradient !== "none") args.push(`gradient = ${rString(st.gradient)}`);
  if (st.linewidth !== 0.25) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.linetype && st.linetype !== "solid") args.push(`linetype = ${rString(st.linetype)}`);
  if (st.alpha !== 0.7) args.push(`alpha = ${num(st.alpha)}`);
  if (st.placement && st.placement !== "auto") args.push(`placement = ${rString(st.placement)}`);
  args.push(...trackArgs(st));
  return `add_extra_ridge(${args.join(", ")})`;
}

function lineCall(st, args) {
  args.unshift(`value = ${rSym(st.value)}`);
  if (st.group) args.push(`group = ${rSym(st.group)}`);
  if (st.colorField) args.push(`color = ${rSym(st.colorField)}`);
  else if (!sameHex(st.color, EXTRA.lineColor)) args.push(`color = ${rString(st.color)}`);
  args.push(...paletteArg(st));
  if (st.linewidth !== 0.6) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.linetype && st.linetype !== "solid") args.push(`linetype = ${rString(st.linetype)}`);
  if (st.alpha !== 1) args.push(`alpha = ${num(st.alpha)}`);
  if (st.naAction === "connect") args.push(`na_action = "connect"`);
  if (st.closed) args.push("closed = TRUE");
  args.push(...trackArgs(st));
  return `add_extra_tip_connect_line(${args.join(", ")})`;
}

function boxCall(st, args) {
  if (st.stats) {
    const keys = ["ymin", "lower", "middle", "upper", "ymax", "outliers"].filter((k) => st.stats[k]);
    args.push(`stats = c(${keys.map((k) => `${k} = ${rString(st.stats[k])}`).join(", ")})`);
  } else args.unshift(`value = ${rSym(st.value)}`);
  if (st.boxWidth !== 0.65) args.push(`box_width = ${num(st.boxWidth)}`);
  if (!st.stats && st.coef !== 1.5) args.push(`coef = ${num(st.coef)}`);
  if (st.outliers === false) args.push("outliers = FALSE");
  if (st.fillField) args.push(`fill = ${rSym(st.fillField)}`);
  else if (!sameHex(st.fill, EXTRA.boxFill)) args.push(`fill = ${rString(st.fill)}`);
  if (st.colorField) args.push(`color = ${rSym(st.colorField)}`);
  else if (!sameHex(st.color, EXTRA.boxColor)) args.push(`color = ${rString(st.color)}`);
  args.push(...paletteArg(st));
  if (st.linewidth !== 0.4) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.alpha !== 1) args.push(`alpha = ${num(st.alpha)}`);
  args.push(...trackArgs(st));
  return `add_extra_boxplot(${args.join(", ")})`;
}

function violinCall(st, args) {
  if (st.stats) {
    const keys = ["y", "density", "n"].filter((k) => st.stats[k]);
    args.push(`stats = c(${keys.map((k) => `${k} = ${rString(st.stats[k])}`).join(", ")})`);
  } else args.unshift(`value = ${rSym(st.value)}`);
  if (st.scale && st.scale !== "width") args.push(`scale = ${rString(st.scale)}`);
  if (!st.stats) {
    if (st.trim === false) args.push("trim = FALSE");
    if (typeof st.bw === "number") args.push(`bw = ${num(st.bw)}`);
    else if (st.bw && st.bw !== "nrd0") args.push(`bw = ${rString(st.bw)}`);
    if (st.adjust != null && st.adjust !== 1) args.push(`adjust = ${num(st.adjust)}`);
  }
  if (st.drawQuantiles?.length) args.push(`draw_quantiles = ${vec(st.drawQuantiles, num)}`);
  if (st.boxWidth !== 0.65) args.push(`box_width = ${num(st.boxWidth)}`);
  if (st.fillField) args.push(`fill = ${rSym(st.fillField)}`);
  else if (!sameHex(st.fill, EXTRA.boxFill)) args.push(`fill = ${rString(st.fill)}`);
  if (st.colorField) args.push(`color = ${rSym(st.colorField)}`);
  else if (!sameHex(st.color, EXTRA.boxColor)) args.push(`color = ${rString(st.color)}`);
  args.push(...paletteArg(st));
  if (st.saturation != null && st.saturation !== 1) args.push(`saturation = ${num(st.saturation)}`);
  if (st.linewidth !== 0.25) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.alpha !== 0.3) args.push(`alpha = ${num(st.alpha)}`);
  args.push(...trackArgs(st));
  return `add_extra_violin(${args.join(", ")})`;
}

// Node pies: join key, columns and styles are written only when they differ from the defaults; named palettes are written as named vectors.
function pieCall(st, tables) {
  const t = tables.get(st.data);
  if (!t) return null;
  const args = [`data = ${t.expr}`];
  const q = (s) => rString(String(s));
  if (st.treeBy === "mrca") args.push(`tips = ${vec(st.tips ?? [], q)}`);
  else if (st.dataBy) args.push(`by = ${st.treeBy === st.dataBy ? q(st.dataBy) : `c(${st.treeBy} = ${q(st.dataBy)})`}`);
  if (st.columns?.length) args.push(`columns = ${vec(st.columns, q)}`);
  else if (st.category && st.value) args.push(`category = ${q(st.category)}`, `value = ${q(st.value)}`);
  else if (st.format && st.format !== "auto") args.push(`format = ${q(st.format)}`);
  if (st.sizeBy) {
    args.push(`size_by = ${q(st.sizeBy)}`);
    const [a, b] = st.sizeRange ?? [2, 8];
    if (a !== 2 || b !== 8) args.push(`size_range = c(${num(a)}, ${num(b)})`);
  } else if (st.size !== 4) args.push(`size = ${num(st.size)}`);
  if (st.sizeUnit === "data") args.push(`size_unit = "data"`);
  if (st.palette != null) {
    if (Array.isArray(st.palette)) args.push(`palette = c(${st.palette.map(q).join(", ")})`);
    else if (typeof st.palette === "object") args.push(`palette = c(${Object.entries(st.palette).map(([k, v]) => `${rName(k) ? k : q(k)} = ${q(v)}`).join(", ")})`);
    else args.push(`palette = ${q(st.palette)}`);
  }
  if (st.startAngle !== 90) args.push(`start_angle = ${num(st.startAngle)}`);
  if (st.borderColor == null) args.push("border_color = NA");
  else if (!isWhite(st.borderColor)) args.push(`border_color = ${q(st.borderColor)}`);
  if (st.linewidth !== 0.2) args.push(`linewidth = ${num(st.linewidth)}`);
  if (st.alpha !== 1) args.push(`alpha = ${num(st.alpha)}`);
  if (st.legend === false) args.push("legend = FALSE");
  return `add_node_pie(${args.join(", ")})`;
}

// Tables used by peripheral layers: one object per table (the R widget keeps the original object name).
function extraTables(cfg, stack, lines, notes) {
  const tables = new Map();
  let k = 0;
  for (const l of stack) {
    const id = l.params?.data;
    if (!(l.type.startsWith("extra_") || l.type === "node_pie") || id == null || tables.has(id)) continue;
    const d = cfg.extraData?.[id];
    if (!d) continue;
    const src = tableSource(d, `extra_data${++k > 1 ? `_${k}` : ""}`, notes);
    lines.push(...src.lines);
    tables.set(id, src);
  }
  const renameId = cfg.rename?.table;
  const renameTable = renameId != null && !tables.has(renameId) && cfg.extraData?.[renameId];
  if (renameTable) {
    const src = tableSource(renameTable, `extra_data${++k > 1 ? `_${k}` : ""}`, notes);
    lines.push(...src.lines);
    tables.set(renameId, src);
  }
  return tables;
}

export function generateScript(cfg, output = "taijitree.pdf", { preview = true } = {}) {
  const { code, notes } = cfg.panels ? generateFigureR(cfg) : generateR(cfg);
  return { code: code.replace(/\n$/, ` |>\n  save_plot(${rString(output)}${preview ? "" : ", view_plot = FALSE"})\n`), notes };
}

const TOKEN = /(#[^\n]*)|("(?:[^"\\]|\\.)*")|\b(TRUE|FALSE|NULL|NA|function)\b|(\b\d+(?:\.\d+)?\b)|([A-Za-z_.][\w.]*)(?=\s*\()|(\|>|<-|::)/g;
const CLASSES = ["c", "s", "k", "n", "f", "o"];
const escapeHtml = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

// Long code (large embedded tables) is shown as plain text: highlighting it would stall every update.
const HIGHLIGHT_MAX = 200000;

export function highlightR(code) {
  if (code.length > HIGHLIGHT_MAX) return escapeHtml(code);
  let out = "";
  let last = 0;
  for (const m of code.matchAll(TOKEN)) {
    out += escapeHtml(code.slice(last, m.index));
    const cls = CLASSES[m.findIndex((g, i) => i > 0 && g !== undefined) - 1];
    out += `<span class="tok-${cls}">${escapeHtml(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + escapeHtml(code.slice(last));
}

// Lines longer than this (embedded data columns) are shown unhighlighted: one span per value is what stalls the page.
const HIGHLIGHT_LINE_MAX = 10000;
const shownLines = new WeakMap();

// Writes code into `el` one element per line and touches only the lines that changed: unchanged lines keep their
// elements (a line diff weighted by length, so long embedded table columns are never re-inserted and re-laid out).
export function renderCode(el, code) {
  const lines = code.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const prev = shownLines.get(el);
  if (!prev) el.replaceChildren();
  const old = prev ?? [];
  let head = 0;
  while (head < lines.length && head < old.length && lines[head] === old[head]) head++;
  let tail = 0;
  while (tail < lines.length - head && tail < old.length - head && lines[lines.length - 1 - tail] === old[old.length - 1 - tail]) tail++;
  const a = old.slice(head, old.length - tail);
  const b = lines.slice(head, lines.length - tail);
  const nodes = [...el.children].slice(head, old.length - tail);
  const next = el.children[old.length - tail] ?? null;
  const make = (text) => {
    const line = document.createElement("span");
    line.innerHTML = text.length > HIGHLIGHT_LINE_MAX ? escapeHtml(text) : highlightR(text);
    return line;
  };
  if (a.length * b.length > 1e6) {
    for (const n of nodes) n.remove();
    for (const text of b) el.insertBefore(make(text), next);
  } else {
    // best[i][j]: characters kept by the best common subsequence of a[i..] and b[j..].
    const w = b.length + 1;
    const best = new Float64Array((a.length + 1) * w);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        const keep = a[i] === b[j] ? a[i].length + 1 + best[(i + 1) * w + j + 1] : 0;
        best[i * w + j] = Math.max(keep, best[(i + 1) * w + j], best[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j] && best[i * w + j] === a[i].length + 1 + best[(i + 1) * w + j + 1]) {
        i++;
        j++;
      } else if (j >= b.length || (i < a.length && best[(i + 1) * w + j] >= best[i * w + j + 1])) nodes[i++].remove();
      else el.insertBefore(make(b[j++]), nodes[i] ?? next);
    }
  }
  shownLines.set(el, lines);
}

// ---- Figures ----

const LINK_R_DEFAULT = { show: true, shape: "curve", color: "#7f7f7f", linewidth: 0.3, alpha: 0.7, curvature: 0.5, linetype: "solid", naColor: "#7F7F7F" };

// Code of a figure: each panel's plot is built in its own local() block (the single-plot code unchanged), then
// taijifigure() arranges them and add_panel_links() joins them.
// R code of a figure: datasets read by more than one panel or link are read once at the top; each tree panel is its own
// script in local(); map panels and links name the dataset they read.
export function generateFigureR({ figure, panels, links = [] }) {
  const notes = [];
  const lines = ["library(taijitree)", ""];
  const uses = new Map();
  const use = (id) => id != null && uses.set(id, (uses.get(id) ?? 0) + 1);
  const treeIds = (p) => [...new Set([...(p.config.joins ?? []).map((j) => p.hubOf?.[j.id]), ...Object.keys(p.config.extraData ?? {}).map((id) => p.hubOf?.[id])])];
  for (const p of panels) for (const id of p.type === "map" ? [...new Set(p.config.layers.map((l) => l.source?.data?.id))] : treeIds(p)) use(id);
  for (const l of links) use(l.data?.id);
  const read = new Map();
  const names = new Set();
  const nameOf = (d, fallback) => {
    const stem = String(d.file ?? d.name ?? "").replace(/\.[^.]*$/, "").replace(/[^\w.]/g, "_");
    let base = rName(stem) && stem ? stem : fallback;
    let name = base;
    for (let k = 2; names.has(name); k++) name = `${base}_${k}`;
    names.add(name);
    return name;
  };
  const datasetExpr = (d, fallback) => {
    if (read.has(d.id)) return read.get(d.id);
    const src = tableSource({ ...d.table, name: d.name, file: d.file ?? d.name, format: d.format, builtin: d.builtin, expr: d.expr, path: d.path, edited: d.edited, editedFile: d.editedFile, sheet: d.sheet }, nameOf(d, fallback), notes);
    lines.push(...src.lines);
    read.set(d.id, src.expr);
    return src.expr;
  };
  // The file of a geographic layer is named by a variable the code defines at the top: Studio never knows where the file
  // is on the user's computer, so the path is a placeholder to be set (or the path the code was read with).
  const geoFiles = new Map();
  const geoExpr = (src) => {
    if (geoFiles.has(src.id)) return geoFiles.get(src.id);
    const stem = String(src.files?.[0] ?? src.name ?? "file").replace(/\.[^.]*$/, "").replace(/[^\w.]/g, "_");
    let base = `${rName(stem) && stem ? stem : "geo"}_file`;
    let name = base;
    for (let k = 2; names.has(name); k++) name = `${base}_${k}`;
    names.add(name);
    const shp = (src.files ?? []).find((f) => /\.(shp|zip|tif|tiff)$/i.test(f)) ?? src.files?.[0] ?? `${src.name}.${src.kind === "raster" ? "tif" : "shp"}`;
    lines.push(`${name} <- ${rString(src.path ?? shp)}`);
    if (!src.portable) notes.push("geoFiles");
    geoFiles.set(src.id, name);
    return name;
  };
  const datasets = new Map([...panels.flatMap((p) => (p.type === "map" ? p.config.layers.map((l) => l.source?.data) : p.datasets ?? [])), ...links.map((l) => l.data)].filter(Boolean).map((d) => [d.id, d]));
  let shared = 0;
  for (const [id, n] of uses) if (n > 1 && datasets.has(id)) (datasetExpr(datasets.get(id), `dataset_${++shared}`));
  if (read.size) lines.push("");
  const mapCalls = new Map();
  for (const p of panels) {
    if (p.type === "map") {
      const { lines: own, calls } = mapPanelCall(p, (d) => datasetExpr(d, `${p.id}_data`), geoExpr);
      lines.push(...own);
      mapCalls.set(p.id, calls.join(" |>\n  "));
      continue;
    }
    const cfg = withExprs(p.config, (local) => read.get(p.hubOf?.[local]));
    const one = generateR(cfg);
    notes.push(...one.notes);
    const body = one.code.replace(/^library\(taijitree\)\n\n?/, "").trimEnd().split("\n");
    lines.push(`${p.id} <- local({`, ...body.map((l) => (l ? `  ${l}` : l)), "})", "");
  }
  const calls = [];
  links.forEach((l, k) => {
    const expr = datasetExpr(l.data, links.length > 1 ? `relations${k + 1}` : "relations");
    const st = l.style ?? {};
    const args = [expr, `from = ${rString(l.from)}`, `from_id = ${rString(l.fromCol)}`, `to = ${rString(l.to)}`, `to_id = ${rString(l.toCol)}`];
    if (st.shape && st.shape !== LINK_R_DEFAULT.shape) args.push(`shape = ${rString(st.shape)}`);
    if (st.shape !== "straight" && st.curvature != null && st.curvature !== LINK_R_DEFAULT.curvature) args.push(`curvature = ${num(st.curvature)}`);
    if (st.color && !sameHex(st.color, LINK_R_DEFAULT.color)) args.push(`color = ${rString(st.color)}`);
    if (st.linewidth != null && st.linewidth !== LINK_R_DEFAULT.linewidth) args.push(`linewidth = ${num(st.linewidth)}`);
    if (st.alpha != null && st.alpha !== LINK_R_DEFAULT.alpha) args.push(`alpha = ${num(st.alpha)}`);
    if (st.linetype && st.linetype !== LINK_R_DEFAULT.linetype) args.push(`linetype = ${rString(st.linetype)}`);
    if (st.colorBy) {
      args.push(`color_by = ${rString(st.colorBy)}`);
      if (st.palette != null) args.push(`palette = ${paletteExpr(st.palette)}`);
      if (st.naColor && !sameHex(st.naColor, LINK_R_DEFAULT.naColor)) args.push(`na_color = ${rString(st.naColor)}`);
    }
    if (st.show === false) args.push("show = FALSE");
    calls.push(`  add_panel_links(${args.join(", ")})`);
  });
  if (links.length) lines.push("");
  const figArgs = [];
  if (figure.arrange && figure.arrange !== "horizontal") figArgs.push(`arrange = ${rString(figure.arrange)}`);
  if (figure.split != null && Math.abs(figure.split - 0.5) > 1e-9) figArgs.push(`split = ${num(Number(figure.split.toFixed(4)))}`);
  if (figure.legend && figure.legend !== "panels") figArgs.push(`legend = ${rString(figure.legend)}`);
  if (figure.mergeLegends) figArgs.push("merge_legends = TRUE");
  for (const [key, arg] of [["textSize", "legend_text_size"], ["titleSize", "legend_title_size"], ["spacing", "legend_spacing"]]) if (figure.legendStyle?.[key] != null) figArgs.push(`${arg} = ${num(figure.legendStyle[key])}`);
  // The canvas (millimetres) and the box of each panel on it.
  const cv = figure.canvas?.enabled ? figure.canvas : null;
  const mm = (v) => num(Number(v.toFixed(4)));
  if (cv) {
    figArgs.push(`width = ${mm(cv.width)}`, `height = ${mm(cv.height)}`);
    if (cv.background && !sameHex(cv.background, "#FFFFFF")) figArgs.push(`background = ${rString(cv.background)}`);
    if (cv.margin !== 10) figArgs.push(`margin = ${mm(cv.margin)}`);
  }
  const boxes = cv ? panels.filter((p) => cv.layout?.[p.id]).map((p) => {
    const b = cv.layout[p.id];
    return `  set_panel_layout(${rString(p.id)}, x = ${mm(b.x)}, y = ${mm(b.y)}, width = ${mm(b.w)}, height = ${mm(b.h)})`;
  }) : [];
  const chain = [`taijifigure(${figArgs.join(", ")})`, ...panels.map((p) => (p.type === "map" ? `  ${mapCalls.get(p.id)}` : `  add_tree_panel(${p.id}, id = ${rString(p.id)})`)), ...calls, ...boxes];
  lines.push(chain.join(" |>\n"));
  return { code: lines.join("\n") + "\n", notes: [...new Set(notes)] };
}

// A tree panel's configuration with the tables read at the top of the figure code named by their object.
function withExprs(cfg, exprOf) {
  const joins = (cfg.joins ?? []).map((j) => (exprOf(j.id) ? { ...j, expr: exprOf(j.id) } : j));
  const extraData = cfg.extraData ? Object.fromEntries(Object.entries(cfg.extraData).map(([id, d]) => [id, exprOf(id) ? { ...d, expr: exprOf(id) } : d])) : cfg.extraData;
  return { ...cfg, joins, ...(extraData ? { extraData } : {}) };
}

// Defaults of add_map_panel(): each glyph's own (as SYMBOL_DEFAULTS in map.js) and the rest.
const MAP_SYMBOL_R = { point: { colorBy: "none", sizeBy: "none", size: 3, minSize: 1, maxSize: 6 }, bubble: { colorBy: "none", sizeBy: "count", size: 3, minSize: 0, maxSize: 10 }, pie: { colorBy: "category", sizeBy: "count", size: 4, minSize: 0, maxSize: 10 } };
const MAP_R_DEFAULT = { color: "#1f77b4", alpha: 0.85, border: "#333333", linewidth: 0.2, naColor: "#7F7F7F", land: "#e6e6e6", landBorder: "#a8a8a8", ocean: "#ffffff" };

const rPalette = (p) => (typeof p === "string" ? rString(p) : Array.isArray(p) ? `c(${p.map(rString).join(", ")})` : `c(${Object.entries(p).map(([k, v]) => `${rName(k) ? k : rString(k)} = ${rString(v)}`).join(", ")})`);

// Arguments of one map layer: its dataset and columns, glyph, mappings, symbol settings, name, visibility and legend
// titles, where they differ from the defaults (add_map_panel() and add_map_layer() take them alike).
function mapLayerArgs(l, datasetExpr) {
  const sym = l.symbol;
  const glyph = l.type;
  const d = MAP_SYMBOL_R[glyph];
  const sp = l.source.spec;
  const args = [datasetExpr(l.source.data), `longitude = ${rString(sp.lon)}`, `latitude = ${rString(sp.lat)}`, `site = ${rString(sp.site)}`];
  if (sp.mode !== "raw") args.push(`mode = ${rString(sp.mode)}`);
  if (sp.mode === "raw" && sp.sample) args.push(`sample = ${rString(sp.sample)}`);
  if (sp.mode !== "wide" && sp.category) args.push(`category = ${rString(sp.category)}`);
  if (sp.mode === "long") args.push(`count = ${rString(sp.count)}`);
  if (sp.mode === "wide") args.push(`categories = ${vec(sp.categories ?? [])}`);
  if (sp.value) args.push(`value = ${rString(sp.value)}`);
  if (sp.value && sp.valueStat && sp.valueStat !== "mean") args.push(`value_stat = ${rString(sp.valueStat)}`);
  if (glyph !== "point") args.push(`glyph = ${rString(glyph)}`);
  if (l.name) args.push(`name = ${rString(l.name)}`);
  if (l.visible === false) args.push("visible = FALSE");
  const colorBy = glyph === "pie" ? "category" : sym.colorBy;
  if (colorBy !== d.colorBy) args.push(`color_by = ${rString(colorBy)}`);
  if (sym.sizeBy !== d.sizeBy) args.push(`size_by = ${rString(sym.sizeBy)}`);
  if (glyph === "point" && sym.shapeBy === "category") args.push('shape_by = "category"');
  if (glyph === "point" && sym.shapeBy !== "category" && sym.shape !== "circle") args.push(`shape = ${rString(sym.shape)}`);
  const palette = colorBy === "category" ? sym.palette : colorBy === "value" ? sym.valuePalette : null;
  if (palette != null) args.push(`palette = ${rPalette(palette)}`);
  if (colorBy !== "none" && !sameHex(sym.naColor, MAP_R_DEFAULT.naColor)) args.push(`na_color = ${rString(sym.naColor)}`);
  if (colorBy === "none" && !sameHex(sym.color, MAP_R_DEFAULT.color)) args.push(`color = ${rString(sym.color)}`);
  if (sym.alpha !== MAP_R_DEFAULT.alpha) args.push(`alpha = ${num(sym.alpha)}`);
  if (sym.sizeBy === "none" && sym.size !== d.size) args.push(`size = ${num(sym.size)}`);
  if (sym.sizeBy !== "none" && sym.minSize !== d.minSize) args.push(`min_size = ${num(sym.minSize)}`);
  if (sym.sizeBy !== "none" && sym.maxSize !== d.maxSize) args.push(`max_size = ${num(sym.maxSize)}`);
  if (!sameHex(sym.border, MAP_R_DEFAULT.border)) args.push(`border_color = ${rString(sym.border)}`);
  if (sym.linewidth !== MAP_R_DEFAULT.linewidth) args.push(`linewidth = ${num(sym.linewidth)}`);
  const titles = Object.entries(l.legend?.titles ?? {});
  if (titles.length) args.push(`legend_titles = list(${titles.map(([k, v]) => `${k} = ${rString(v)}`).join(", ")})`);
  if (l.legend?.hidden?.length) args.push(`legend_hidden = ${vec(l.legend.hidden)}`);
  return args;
}

const GEO_LAYER_TYPES = ["vector", "raster"];
// Defaults of add_map_vector_layer() and add_map_raster_layer() (VECTOR_STYLE and RASTER_STYLE in map.js).
const GEO_R_VECTOR = { color: "#DCE8F2", alpha: 1, border: "#8795a3", linewidth: 0.2, shape: "circle", size: 2, naColor: "#7F7F7F" };

// Arguments of a geographic layer: its file (an expression), name, visibility, coordinate system and attribute encoding
// given by the user, style and legend titles, where they differ from the defaults.
function geoLayerArgs(l, fileExpr) {
  const st = l.style;
  const src = l.src ?? {};
  const args = [fileExpr];
  if (l.name) args.push(`name = ${rString(l.name)}`);
  if (l.visible === false) args.push("visible = FALSE");
  if (src.assumedCrs) args.push(`crs = ${rString(src.assumedCrs)}`);
  if (l.type === "vector") {
    if (src.encoding) args.push(`encoding = ${rString(src.encoding)}`);
    if (st.colorBy !== "none") {
      args.push(`color_by = ${rString(st.colorBy)}`, `field = ${rString(st.field)}`);
      const palette = st.colorBy === "category" ? st.palette : st.valuePalette;
      if (palette != null) args.push(`palette = ${rPalette(palette)}`);
      if (!sameHex(st.naColor, GEO_R_VECTOR.naColor)) args.push(`na_color = ${rString(st.naColor)}`);
    } else if (!sameHex(st.color, GEO_R_VECTOR.color)) args.push(`color = ${rString(st.color)}`);
    if (st.alpha !== GEO_R_VECTOR.alpha) args.push(`alpha = ${num(st.alpha)}`);
    const geometry = src.summary?.geometry;
    if (geometry !== "line" && !sameHex(st.border, GEO_R_VECTOR.border)) args.push(`border_color = ${rString(st.border)}`);
    if (st.linewidth !== GEO_R_VECTOR.linewidth) args.push(`linewidth = ${num(st.linewidth)}`);
    if (geometry !== "line" && geometry !== "polygon" && st.shape !== GEO_R_VECTOR.shape) args.push(`shape = ${rString(st.shape)}`);
    if (geometry !== "line" && geometry !== "polygon" && st.size !== GEO_R_VECTOR.size) args.push(`size = ${num(st.size)}`);
  } else {
    if (st.mode !== "auto") args.push(`mode = ${rString(st.mode)}`);
    if (st.bands) args.push(`bands = ${vec(st.bands, num)}`);
    if (st.range) args.push(`range = c(${st.range.map(num).join(", ")})`);
    const palette = st.mode === "categorical" ? st.palette : st.mode === "continuous" ? st.valuePalette : (st.valuePalette ?? st.palette);
    if (palette != null) args.push(`palette = ${rPalette(palette)}`);
    if (st.alpha !== 1) args.push(`alpha = ${num(st.alpha)}`);
    if (st.resample !== "auto") args.push(`resample = ${rString(st.resample)}`);
    if (st.nodata != null) args.push(`nodata = ${num(st.nodata)}`);
  }
  const titles = Object.entries(l.legend?.titles ?? {});
  if (titles.length) args.push(`legend_titles = list(${titles.map(([k, v]) => `${k} = ${rString(v)}`).join(", ")})`);
  if (l.legend?.hidden?.length) args.push(`legend_hidden = ${vec(l.legend.hidden)}`);
  return args;
}

// add_map_panel() with the bottom layer, the base map and the legend layout, then add_map_layer() for each layer
// above it, bottom up, so R stacks the layers as the list shows them (the first is drawn on top).
function mapPanelCall(p, datasetExpr, geoExpr) {
  const { style, extent, projection, legend = {} } = p.config;
  const layers = [...p.config.layers].reverse();
  const isGeo = (l) => GEO_LAYER_TYPES.includes(l.type);
  // A glyph layer at the bottom is the data of add_map_panel(); with a geographic layer there, the panel starts empty.
  const lead = isGeo(layers[0]) ? null : mapLayerArgs(layers[0], datasetExpr);
  const rest = lead ? layers.slice(1) : layers;
  const args = lead ? [lead[0], `id = ${rString(p.id)}`, ...lead.slice(1)] : [`id = ${rString(p.id)}`];
  const ext = extent.kind === "custom" ? `c(${extent.value.map(num).join(", ")})` : extent.kind === "sites" ? null : extent.kind === "world" ? '"world"' : rString(extent.value);
  if (ext) args.push(`extent = ${ext}`);
  if (projection !== "natural_earth" && p.config.basemap !== "osm") args.push(`projection = ${rString(projection)}`);
  if (p.config.basemap === "osm") args.push('basemap = "osm"');
  if (p.config.centralParallel != null && p.config.centralParallel !== "auto") args.push(`central_parallel = ${num(p.config.centralParallel)}`);
  if (p.config.centralMeridian != null && p.config.centralMeridian !== "auto") args.push(`central_meridian = ${num(p.config.centralMeridian)}`);
  if (style.graticule) args.push("graticule = TRUE");
  if (style.graticule && style.graticuleLabels === false) args.push("graticule_labels = FALSE");
  for (const [key, arg] of [["land", "land_color"], ["landBorder", "land_border_color"], ["ocean", "ocean_color"]]) if (!sameHex(style[key], MAP_R_DEFAULT[key])) args.push(`${arg} = ${rString(style[key])}`);
  if (legend.position && legend.position !== "topright") args.push(`legend_position = ${rString(legend.position)}`);
  if (legend.direction) args.push(`legend_direction = ${rString(legend.direction)}`);
  for (const [key, arg] of [["ncol", "legend_ncol"], ["textSize", "legend_text_size"], ["titleSize", "legend_title_size"], ["keySize", "legend_key_size"], ["spacing", "legend_spacing"]]) if (legend[key] != null) args.push(`${arg} = ${num(legend[key])}`);
  if (legend.relative) args.push(`legend_offset = c(${legend.relative.map((v) => num(Number(v.toFixed(4)))).join(", ")})`);
  const calls = [`add_map_panel(${args.join(", ")})`];
  for (const l of rest) {
    if (isGeo(l)) {
      const a = geoLayerArgs(l, geoExpr(l.src));
      calls.push(`${l.type === "vector" ? "add_map_vector_layer" : "add_map_raster_layer"}(${[a[0], `panel = ${rString(p.id)}`, ...a.slice(1)].join(", ")})`);
      continue;
    }
    const a = mapLayerArgs(l, datasetExpr);
    calls.push(`add_map_layer(${[a[0], `panel = ${rString(p.id)}`, ...a.slice(1)].join(", ")})`);
  }
  return { lines: [], calls };
}
