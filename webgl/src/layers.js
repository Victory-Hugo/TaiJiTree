import { HIGHLIGHT_DEFAULTS, BALANCE_DEFAULTS, LABEL_DEFAULTS } from "./annotations.js";
import { LINK_DEFAULTS } from "./links.js";

// Ordered Layer Model: the draw order, visibility, parameters and data mapping of every layer, independent of
// the renderer. `layers[0]` is drawn first (bottom). Each layer is { id, type, visible, params }; the data
// mapping of a layer is `params.colorBy`. The tree skeleton (branches and collapsed wedges) is the `tree` layer.
export const TREE_TYPE = "tree";

const BLACK = [0, 0, 0, 255];
const color = () => ({ autoColor: true, color: "black", colorRgba: BLACK, mapped: false, rgba: null, colorBy: null });

// rendering: "gl" layers draw geometry on the WebGL canvas, "2d" layers on the Canvas2D overlay, "mixed" both.
// below: may be placed under the tree layer (R `to_bottom`). node: the layer is anchored at tree nodes, in
// `params[nodeKey]` (one node, or a list). geometry: the layer's GPU data comes from buildLayerGeometry.
export const LAYER_TYPES = {
  tree: { fn: null, rendering: "mixed", fixed: true },
  highlight: { fn: "add_highlight", rendering: "gl", below: true, node: true, nodeKey: "node", geometry: true },
  balance_highlight: { fn: "add_balance_highlight", rendering: "gl", below: true, node: true, nodeKey: "node", geometry: true },
  clade_label: { fn: "add_clade_label", rendering: "mixed", node: true, nodeKey: "nodes", geometry: true },
  link: { fn: "add_link", rendering: "2d", node: true, nodeKey: "pairs" },
  node_range: { fn: "add_node_range", rendering: "gl", mapped: true, scope: "ranges" },
  annotation_text: { fn: "add_annotation_text", rendering: "2d", node: true, nodeKey: "nodes", mapped: true, scope: "targets" },
  tip_labels: { fn: "add_tip_labels", rendering: "2d", mapped: true, scope: "tips" },
  tip_points: { fn: "add_tip_points", rendering: "gl", mapped: true, scope: "tips" },
  node_points: { fn: "add_node_points", rendering: "gl", mapped: true, scope: "nodes" },
  tip_point_lines: { fn: "add_tip_point_lines", rendering: "2d", mapped: true, scope: "tips" },
  node_labels: { fn: "add_node_labels", rendering: "2d", mapped: true, scope: "nodes" },
  branch_lengths: { fn: "add_branch_lengths", rendering: "2d", mapped: true, scope: "all" },
  root_point: { fn: "add_root_point", rendering: "gl", mapped: true, scope: "root" },
  root_edge: { fn: "add_root_edge", rendering: "2d" },
  scale_grid: { fn: "add_scale_grid", rendering: "2d", below: true },
  scale_bar: { fn: "add_scale_bar", rendering: "2d" },
  extra_heatmap: { fn: "add_extra_heatmap", rendering: "mixed", extra: true },
  extra_tile: { fn: "add_extra_tile", rendering: "mixed", extra: true },
  extra_absolute_bar: { fn: "add_extra_absolute_bar", rendering: "mixed", extra: true },
  extra_relative_bar: { fn: "add_extra_relative_bar", rendering: "mixed", extra: true },
  extra_point: { fn: "add_extra_point", rendering: "mixed", extra: true },
  extra_line: { fn: "add_extra_tip_connect_line", rendering: "mixed", extra: true },
  extra_boxplot: { fn: "add_extra_boxplot", rendering: "mixed", extra: true },
  extra_violin: { fn: "add_extra_violin", rendering: "mixed", extra: true },
  extra_ridge: { fn: "add_extra_ridge", rendering: "mixed", extra: true },
  node_pie: { fn: "add_node_pie", rendering: "gl", data: true },
};

export const LAYER_GROUPS = [
  { name: "tips", types: ["tip_labels", "tip_points", "tip_point_lines"] },
  { name: "nodes", types: ["node_labels", "annotation_text", "node_points", "node_range", "node_pie"] },
  { name: "branches", types: ["branch_lengths", "root_edge", "root_point"] },
  { name: "grid", types: ["scale_grid", "scale_bar"] },
  { name: "extra", types: ["extra_heatmap", "extra_tile", "extra_absolute_bar", "extra_relative_bar", "extra_point", "extra_line", "extra_boxplot", "extra_violin", "extra_ridge"] },
];
export const ADDABLE_TYPES = LAYER_GROUPS.flatMap(g => g.types);
export const TEXT_DEFAULTS = { family: null, bold: null, italic: null, vjust: 0.5, box: false, boxFillEnabled: true, boxFill: "white", boxRgba: [255, 255, 255, 255], boxBorder: true, boxBorderColor: null, boxBorderRgba: null, boxLinewidth: 0.25, alpha: 1 };

// Outer annotation layers (add_extra_*()): `data` is null (the joined tree data) or the id of a dataset in
// App.extraData; treeBy / dataBy are the explicit tip key. Colours are fixed hex values, never theme-driven.
const EXTRA_BASE = () => ({ data: null, treeBy: "label", dataBy: null, palette: null, naColor: "#E5E5E5", track: null, width: null, gap: null, alpha: 1, legend: true, autoColor: false });

const DEFAULTS = {
  tip_labels: () => ({ ...TEXT_DEFAULTS, fontsize: "auto", align: false, hjust: null, vjust: null, ...color() }),
  tip_points: () => ({ size: "auto", shape: 16, ...color() }),
  node_points: () => ({ size: "auto", shape: 16, ...color() }),
  tip_point_lines: () => ({ linetype: "dotted", linewidth: "auto", inherit: true, ...color() }),
  node_labels: () => ({ ...TEXT_DEFAULTS, fontsize: "auto", hjust: 1, ...color() }),
  branch_lengths: () => ({ digits: 3, fontsize: "auto", family: null, bold: null, italic: null, vjust: -0.3, ...color() }),
  root_point: () => ({ size: "auto", shape: 16, ...color() }),
  root_edge: () => ({ rootedge: null, linewidth: "auto", linetype: "solid", alpha: 1, lineend: "round", ...color() }),
  scale_grid: () => ({ autoColor: false, position: null, interval: null, labels: true, extent: "tree", color: "#CCCCCC", colorRgba: [204, 204, 204, 255], linewidth: 0.5, linetype: "dashed", alpha: 0.8, labelPosition: null, fontsize: 6, family: null, bold: null, italic: null, labelColor: "#666666", labelRgba: [102, 102, 102, 255], labelOffsetX: 0, labelOffsetY: 0, time: "auto", reference: null, reverse: false, unit: null }),
  scale_bar: () => ({ length: "auto", position: "bottom_left", unit: null, linewidth: 0.5, fontsize: "auto", family: null, bold: null, italic: null, ...color() }),
  highlight: () => ({ ...HIGHLIGHT_DEFAULTS, node: -1 }),
  balance_highlight: () => ({ ...BALANCE_DEFAULTS, node: -1 }),
  clade_label: () => ({ ...LABEL_DEFAULTS, nodes: [], label: "" }),
  link: () => ({ ...LINK_DEFAULTS, pairs: [], color: "black", colorRgba: [0, 0, 0, 255] }),
  node_range: () => ({ range: null, center: "auto", linewidth: 1, alpha: 0.5, ...color(), autoColor: false, color: "#0072b2", colorRgba: [0, 114, 178, 255] }),
  annotation_text: () => ({ ...TEXT_DEFAULTS, scope: "nodes", nodes: [], source: "text", text: "", field: null, annotation: null, digits: 2, left: "[", right: "]", sep: ", ", values: null, codeLabel: null, codeData: null, fontsize: "auto", hjust: 0.5, vjust: 0.5, box: false, boxFillEnabled: true, boxFill: "white", boxRgba: [255, 255, 255, 255], ...color() }),
  tree: () => ({}),
  extra_heatmap: () => ({ ...EXTRA_BASE(), columns: [], variable: null, value: null, limits: null, borderColor: null, linewidth: 0, showColnames: true }),
  extra_tile: () => ({ ...EXTRA_BASE(), columns: [], variable: null, value: null, borderColor: null, linewidth: 0, showColnames: true }),
  extra_absolute_bar: () => ({ ...EXTRA_BASE(), value: null, color: "#4682B4", colorField: null, position: "stack", limits: null, borderColor: null, linewidth: 0, axis: false, grid: false }),
  extra_relative_bar: () => ({ ...EXTRA_BASE(), value: null, color: "#4682B4", colorField: null, borderColor: null, linewidth: 0, axis: false, grid: false }),
  extra_point: () => ({ ...EXTRA_BASE(), value: null, color: "#000000", colorField: null, size: 1.5, sizeField: null, sizeRange: [1, 5], shape: 16, limits: null, axis: false, grid: false }),
  // Outer line: group (or colorField) splits the lines; naAction "break" | "connect"; closed only in circular / radial.
  extra_line: () => ({ ...EXTRA_BASE(), naColor: "#7F7F7F", value: null, group: null, color: "#4682B4", colorField: null, linewidth: 0.6, linetype: "solid", naAction: "break", closed: false, limits: null, axis: false, grid: false }),
  // Outer boxplot: raw `value` or precomputed `stats` ({ ymin, lower, middle, upper, ymax, outliers? } column names).
  extra_boxplot: () => ({ ...EXTRA_BASE(), naColor: "#7F7F7F", value: null, stats: null, boxWidth: 0.65, coef: 1.5, outliers: true, fill: "#4682B4", fillField: null, color: "#4D4D4D", colorField: null, linewidth: 0.4, limits: null, axis: false, grid: false }),
  // Outer violin: raw `value` (density per tip) or precomputed `stats` ({ y, density, n? } column names).
  extra_violin: () => ({ ...EXTRA_BASE(), naColor: "#7F7F7F", value: null, stats: null, scale: "width", trim: true, bw: "nrd0", adjust: 1, drawQuantiles: null, boxWidth: 0.65, fill: "#4682B4", fillField: null, color: "#4D4D4D", colorField: null, saturation: 1, linewidth: 0.25, alpha: 0.3, limits: null, axis: false, grid: false }),
  // Outer ridgeline: as the violin, with the number of curve points, peak height (multiple of the tip spacing), side,
  // gradient ("none" | "value" | "density") and placement ("auto" | "track" | "panel").
  extra_ridge: () => ({ ...EXTRA_BASE(), naColor: "#7F7F7F", value: null, stats: null, scale: "width", trim: true, bw: "nrd0", adjust: 1, points: 128, height: 0.85, side: "positive", baseline: true, drawQuantiles: null, fill: "#4682B4", fillField: null, color: "#4D4D4D", colorField: null, saturation: 1, gradient: "none", linewidth: 0.25, linetype: "solid", alpha: 0.7, placement: "auto", limits: null, axis: false, grid: false }),
  // Node pies (add_node_pie()): `data` is the id of a dataset in App.extraData; treeBy is "node", "label" or "mrca"
  // (tips: the tip-label columns). palette: null, a palette name, a colour array, or an object of colours by category.
  node_pie: () => ({ data: null, treeBy: "node", dataBy: null, tips: [], format: "auto", columns: [], category: null, value: null, size: 4, sizeUnit: "mm", sizeBy: null, sizeRange: [2, 8], palette: null, startAngle: 90, borderColor: "#FFFFFF", linewidth: 0.2, alpha: 1, legend: true, autoColor: false }),
};

export const typeInfo = (type) => LAYER_TYPES[type];
export const isMappable = (layer) => !!LAYER_TYPES[layer.type]?.mapped;
export function defaultParams(type) {
  const params = DEFAULTS[type]();
  if ("boxFill" in params) params.autoBoxFill = true;
  if ("color" in params && params.autoColor == null) params.autoColor = true;
  return params;
}

let counter = 0;
export function nextId() {
  return `L${++counter}`;
}

// Ids restored from a configuration or from R must not collide with ids created later.
export function reserveId(id) {
  const m = /^L(\d+)$/.exec(String(id));
  if (m) counter = Math.max(counter, Number(m[1]));
}

export function makeLayer(type, params = {}, { id = null, visible = true } = {}) {
  if (!LAYER_TYPES[type]) throw new Error(`Unknown layer type: ${type}`);
  if (id) reserveId(id);
  const resolved = { ...DEFAULTS[type](), ...params };
  if ("color" in resolved) resolved.autoColor = params.autoColor ?? (("color" in params || "colorRgba" in params) ? false : resolved.autoColor ?? true);
  if ("boxFill" in resolved) resolved.autoBoxFill = params.autoBoxFill ?? !("boxFill" in params || "boxRgba" in params);
  return { id: id ?? nextId(), type, visible, params: resolved };
}

export const treeLayer = () => ({ id: "tree", type: TREE_TYPE, visible: true, params: {} });

export const defaultLayers = (tipLabels = true) => [treeLayer(), makeLayer("tip_labels", {}, { visible: tipLabels })];

export const treeIndex = (layers) => layers.findIndex((l) => l.type === TREE_TYPE);
export const layerById = (layers, id) => layers.find((l) => l.id === id) ?? null;
export const layersOf = (layers, type) => layers.filter((l) => l.type === type);
export const belowTree = (layers, layer) => layers.indexOf(layer) < treeIndex(layers);

// A layer may sit below the tree only if R can express it (`to_bottom`).
function minIndex(layers, type) {
  return LAYER_TYPES[type].below ? 0 : treeIndex(layers) + 1;
}

export function addLayer(layers, layer, at = layers.length) {
  const i = Math.max(minIndex(layers, layer.type), Math.min(layers.length, at));
  return [...layers.slice(0, i), layer, ...layers.slice(i)];
}

export function removeLayer(layers, id) {
  const l = layerById(layers, id);
  return !l || LAYER_TYPES[l.type].fixed ? layers : layers.filter((o) => o !== l);
}

// dir = +1 raises the layer (drawn later, further up), -1 lowers it.
export function canMove(layers, id, dir) {
  const i = layers.findIndex((l) => l.id === id);
  if (i < 0 || LAYER_TYPES[layers[i].type].fixed) return false;
  const j = i + dir;
  return j >= minIndex(layers, layers[i].type) && j < layers.length && j >= 0;
}

export function moveLayer(layers, id, dir) {
  if (!canMove(layers, id, dir)) return layers;
  const i = layers.findIndex((l) => l.id === id);
  const out = layers.slice();
  [out[i], out[i + dir]] = [out[i + dir], out[i]];
  return out;
}

export function setVisible(layers, id, visible) {
  return layers.map((l) => (l.id === id && !LAYER_TYPES[l.type].fixed ? { ...l, visible } : l));
}

export function updateLayer(layers, id, patch) {
  return layers.map((l) => (l.id === id ? { ...l, params: { ...l.params, ...patch } } : l));
}

// tip_point_lines inherits the colour and alignment of the nearest visible tip_labels layer below it, which is the
// layer R's add_tip_point_lines() sees as the latest tip-label layer.
export function inheritedLabels(layers, layer) {
  for (let i = layers.indexOf(layer) - 1; i >= 0; i--) {
    if (layers[i].type === "tip_labels" && layers[i].visible) return layers[i];
  }
  return null;
}

// Layers of a configuration written before the layer model (annotations plus one style object per type), in the
// order of R's usual add_*() calls: bottom highlights, tree, the other highlights, points, tip labels and the layers
// that follow them, root edge, clade labels. Style objects that were switched off had no layer.
export function legacyLayers(annotations = [], styles = {}) {
  const out = [];
  const add = (type, params) => out.push(makeLayer(type, params));
  const highlights = annotations.filter((a) => a.type === "highlight").map(({ type, ...rest }) => rest);
  for (const { toBottom, ...rest } of highlights.filter((h) => h.toBottom)) add("highlight", rest);
  out.push(treeLayer());
  for (const { toBottom, ...rest } of highlights.filter((h) => !h.toBottom)) add("highlight", rest);
  const styled = (type, key) => {
    const { on, ...params } = styles[key] ?? {};
    if (on) add(type, params);
  };
  styled("tip_points", "tipPoints");
  styled("node_points", "nodePoints");
  styled("root_point", "rootPoint");
  styled("tip_labels", "tipLabels");
  styled("tip_point_lines", "tipPointLines");
  styled("node_labels", "nodeLabels");
  styled("branch_lengths", "branchLengths");
  styled("root_edge", "rootEdge");
  for (const { type, ...rest } of annotations.filter((a) => a.type === "clade_label")) add("clade_label", rest);
  return out;
}
