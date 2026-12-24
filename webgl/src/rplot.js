import { treeFromPreorder } from "./model.js";
import { applyConfig, applyLocalConfig } from "./config.js";
import { FULL_HEIGHT } from "./layout.js";
import { metaFromPayload } from "./meta.js";
import { defaultLayers } from "./layers.js";
import { THEME_DEFAULT } from "./theme.js";
import { FONT_DEFAULT } from "./fonts.js";
import { ORIENT_DEFAULT } from "./orient.js";
import { WEDGE_DEFAULT } from "./renderer.js";

function bytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const asArray = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);

export function decodePayload(p) {
  return {
    rootEdge: p.root_edge ?? null,
    parent: new Int32Array(bytes(p.parent).buffer),
    branch: new Float32Array(bytes(p.branch).buffer),
    id: new Int32Array(bytes(p.id).buffer),
    idMax: Number.isInteger(p.id_max) ? p.id_max : null,
    label: asArray(p.label).map((s) => s ?? ""),
  };
}

export function branchColor(tree, p) {
  if (p.color_static) return { static: asArray(p.color_static) };
  if (!p.color_rgba) return null;
  const rgba = bytes(p.color_rgba);
  const ids = new Int32Array(bytes(p.id).buffer);
  let top = 0;
  for (const id of ids) if (id > top) top = id;
  const pos = new Int32Array(top + 1);
  ids.forEach((id, o) => (pos[id] = o));
  const out = new Uint8Array(tree.N * 4);
  for (let v = 0; v < tree.N; v++) {
    const o = pos[tree.nodeId[v]] * 4;
    out.set(rgba.subarray(o, o + 4), v * 4);
  }
  return { rgba: out };
}

// R sends mapped colours as one RGBA entry per node id; the app keeps them per tree index.
function decodeParams(tree, p) {
  const out = { ...p };
  if (p.colorRgba) out.colorRgba = asArray(p.colorRgba);
  out.rgba = null;
  if (p.rgba) {
    const src = bytes(p.rgba);
    out.rgba = new Uint8Array(tree.N * 4);
    for (let v = 0; v < tree.N; v++) out.rgba.set(src.subarray((tree.nodeId[v] - 1) * 4, tree.nodeId[v] * 4), v * 4);
  }
  return out;
}

export function decodeStyles(tree, styles) {
  return Object.fromEntries(Object.entries(styles ?? {}).map(([key, st]) => [key, decodeParams(tree, st)]));
}

export function decodeLayers(tree, layers) {
  return asArray(layers).map((l) => {
    if (!l.params) return l;
    const params = decodeParams(tree, l.params);
    if (l.type === "clade_label") params.nodes = asArray(params.nodes);
    return { ...l, params };
  });
}

// Tables of the outer annotation layers sent by R: one entry per distinct data.frame, columns as vectors.
export function decodeExtraData(data) {
  if (!data) return null;
  const out = {};
  for (const d of asArray(data)) {
    const columns = asArray(d.columns).map(c => {
      const missing = new Set(asArray(c.missing));
      const values = asArray(c.values).map((x, i) => missing.has(i + 1) || (x === "NA" && c.type !== "chr") ? null : x);
      return { name: c.name, type: c.type, values, ...(c.levels ? { levels: asArray(c.levels) } : {}) };
    });
    out[d.id] = { name: d.name ?? null, expr: d.expr ?? null, nrow: d.nrow, columns };
  }
  return out;
}

export function initWidgetApp(app, payload, { layout, collapseNodes = [], clades = [], collapseShape = "max", collapseIsosceles = false, ladderize = false, right = false, localStyles = null, openAngle = 15, lineWidth = "auto", treeExpr = null, colorExpr = null, dataExpr = null, branchLine = null, theme = null, font = null, orientation = null, figurePanel = null, layers = null, annotations = [], styles = null, meta = null, branchSpec = null, legend = null, extraData = null, branchLength = null, collapseStyle = null }) {
  if (layout) app.layout = layout;
  app.loadTree(treeFromPreorder(decodePayload(payload)));
  app.source = { kind: "widget", expr: treeExpr, ladderize: false, right: false, color: colorExpr, data: dataExpr };
  // R sends the tree in its own order; ladderize and the rotations are applied here, as in the drawn R object.
  if (ladderize) app.applyLadderize(true, right);
  if (localStyles) applyLocalConfig(app, localStyles);
  if (ladderize || localStyles) app.rebuild();
  app.setBranchColor(branchColor(app.tree, payload));
  app.meta = metaFromPayload(app.tree, meta);
  app.branchSpec = branchSpec && app.columnOf(branchSpec) ? branchSpec : null;
  if (legend) app.legend = { ...app.legend, ...legend };
  app.openAngle = openAngle;
  app.applyLineWidth(lineWidth);
  if (branchLine) app.applyBranchLine(branchLine);
  if (theme) app.applyTheme(theme);
  if (font) app.applyFont(font);
  if (orientation) app.applyOrientation(orientation);
  if (figurePanel) app.applyPanel(figurePanel);
  const legacy = (a) => (a.type === "clade_label" ? { ...a, nodes: asArray(a.nodes) } : a);
  const collapse = { nodes: collapseNodes, clades, shape: collapseShape, isosceles: collapseIsosceles, height: FULL_HEIGHT, ...(collapseStyle?.style ? { style: collapseStyle.style } : {}), ...(collapseStyle?.style ? { styleExplicit: collapseStyle.styleExplicit ?? {} } : {}) };
  const base = { layout: app.layout, openAngle, branchLine: app.branchLine, theme: app.theme, themeExplicit: app.themeExplicit, font: app.font, orientation: app.orient, panel: app.figure, collapse, ...(branchLength ? { branchLength } : {}), keepColors: true };
  const given = layers ? { layers: decodeLayers(app.tree, layers) } : styles || asArray(annotations).length ? { styles: decodeStyles(app.tree, styles ?? {}), annotations: asArray(annotations).map(legacy) } : null;
  if (given) {
    applyConfig(app, { ...base, ...given, extraData: decodeExtraData(extraData) });
    for (const l of app.layers) {
      if (l.params.colorBy && !app.columnOf(l.params.colorBy)) app.patchLayer(l.id, { colorBy: null });
    }
  } else if (collapseNodes.length || clades.length || collapseShape !== "max" || collapseIsosceles || openAngle !== 15 || branchLength || collapseStyle) {
    applyConfig(app, base);
  }
  app.remap(false);
  app.refreshLayers();
}


// ---- R plot projects ----
// export_studio_project() writes the same data that show_webgl() sends, so a project from R is rebuilt by the code that
// draws the R widget.

export function rplotOptions(x) {
  return {
    layout: x.layout,
    collapseNodes: asArray(x.collapse_nodes),
    clades: asArray(x.clades),
    collapseShape: x.collapse_shape ?? "max",
    collapseIsosceles: !!x.collapse_isosceles,
    ladderize: !!x.ladderize,
    right: !!x.right,
    localStyles: x.local_styles ?? null,
    openAngle: x.open_angle ?? 15,
    lineWidth: x.linewidth ?? "auto",
    treeExpr: x.tree_expr ?? null,
    colorExpr: x.color_expr ?? null,
    dataExpr: x.data_expr ?? null,
    branchLine: x.branch_line ?? null,
    theme: x.theme ?? null,
    font: x.font ?? null,
    orientation: x.orientation ?? null,
    figurePanel: x.figure_panel ?? null,
    layers: x.layers ?? null,
    annotations: x.annotations ?? [],
    styles: x.styles ?? null,
    meta: x.meta ?? null,
    branchSpec: x.branch_spec ?? null,
    legend: x.legend ?? null,
    extraData: x.extra_data ?? null,
    branchLength: x.branch_length ?? null,
    collapseStyle: x.collapse_style ?? null,
  };
}

const RPLOT_LAYOUTS = ["rectangular", "fan", "circular", "ape", "radial", "inward_circular", "slanted", "dendrogram"];

// Checks an R plot before anything is built: the tree, the node numbers every setting refers to and the tables the
// layers read. `fail(code, detail)` throws.
export function checkRPlot(plot, layerTypes, fail) {
  if (!plot || typeof plot !== "object" || !plot.tree) fail("missingField", { field: "plot.tree" });
  if (!RPLOT_LAYOUTS.includes(plot.layout)) fail("badConfig", { reason: `layout ${plot.layout}` });
  let t;
  try {
    t = decodePayload(plot.tree);
  } catch {
    fail("badTree", { reason: "encoding" });
  }
  const N = t.parent.length;
  if (!N || t.branch.length !== N || t.id.length !== N || t.label.length !== N) fail("lengthMismatch", { field: "plot.tree", expected: N, actual: Math.min(t.branch.length, t.id.length, t.label.length) });
  if (t.parent[0] !== -1) fail("badTree", { reason: "root" });
  const ids = new Set();
  for (let i = 0; i < N; i++) {
    if (i > 0 && !(t.parent[i] >= 0 && t.parent[i] < i)) fail("badTree", { reason: "parent", index: i });
    if (ids.has(t.id[i])) fail("duplicateId", { id: t.id[i] });
    ids.add(t.id[i]);
  }
  const node = (ref) => {
    if (!ids.has(Number(ref))) fail("missingReference", { kind: "node", id: ref });
  };
  asArray(plot.collapse_nodes).forEach(node);
  asArray(plot.clades).forEach((c) => node(c.ref));
  const local = plot.local_styles ?? {};
  for (const key of ["rotations", "cladeColors", "wedgeColors"]) asArray(local[key]).forEach((r) => node(r.ref));
  const tables = new Set(asArray(plot.extra_data).map((d) => d.id));
  for (const l of asArray(plot.layers)) {
    if (!l || typeof l.type !== "string") fail("badConfig", { reason: "layer" });
    if (l.type !== "tree" && !layerTypes[l.type]) fail("unknownLayer", { type: l.type });
    const p = l.params ?? {};
    if (l.type === "highlight" || l.type === "balance_highlight") node(p.node);
    else if (l.type === "clade_label" || l.type === "annotation_text") asArray(p.nodes).forEach(node);
    else if (l.type === "link") asArray(p.pairs).flat().forEach(node);
    if (p.data != null && (layerTypes[l.type]?.extra || layerTypes[l.type]?.data) && !tables.has(p.data)) fail("missingReference", { kind: "dataset", id: p.data });
  }
  return { N };
}

// The figure settings of a new App: an R plot replaces the whole figure, so nothing of the previous one is kept.
export function resetFigure(app) {
  app.cancelMotion();
  Object.assign(app, {
    layout: "rectangular", openAngle: 15, collapseHeight: FULL_HEIGHT, collapseCentered: false, wedgeMode: "max", wedgeExplicit: {}, wedgeStyle: { ...WEDGE_DEFAULT },
    font: { ...FONT_DEFAULT }, orient: { ...ORIENT_DEFAULT }, layers: defaultLayers(), activeLayer: null, selected: -1, branchSpec: null, meta: null,
    extraData: new Map(), joinCache: new Map(), cladeColors: [], tipColors: [], tipColorCache: null, rename: null, wedgeStyles: new Map(), curvature: 0,
    legend: { position: "right", titles: {}, hidden: [], shown: [], order: [], textSize: null, spacing: null }, history: { undo: [], redo: [] },
  });
  app.applyPanel(null);
  app.applyTheme({ ...THEME_DEFAULT }, {});
  app.applyBranchLine({});
}
