import { keyString } from "./table.js";
import { labelOf } from "./model.js";
import { DEFAULT_CONTINUOUS, DEFAULT_NA, discreteColors, paletteColors, rampAt, rampColors, rgbaHex as hexOf } from "./colormap.js";
import { LINETYPE_NAMES } from "./linetypes.js";

// A figure holds up to two panels side by side or stacked; each panel keeps its own data, layers and view. Links between
// panels join objects named in a relation table and are drawn in figure coordinates (CSS pixels, origin top left).
// Version 6 is written only by a figure with imported geographic layers (`geoSources`); other figures stay version 5.
export const FIGURE_BASE_VERSION = 5;
export const FIGURE_VERSION = 6;
export const MAX_PANELS = 2;
export const ARRANGES = ["horizontal", "vertical"];
export const PANEL_TYPES = ["tree", "map"];
export const SPLIT_RANGE = [0.15, 0.85];
export const LINK_SHAPES = ["straight", "curve"];
export const LINK_LINETYPES = LINETYPE_NAMES.filter((n) => n !== "blank");
export const LINK_DEFAULT = { show: true, shape: "curve", color: "#7f7f7f", linewidth: 0.3, alpha: 0.7, curvature: 0.5, mode: "auto", filter: "", linetype: "solid", colorBy: "", palette: null, naColor: DEFAULT_NA };
// Links of the selected node are drawn over the others in this colour.
export const LINK_HIGHLIGHT = "#d62728";
export const FIGURE_DEFAULT = { arrange: "horizontal", split: 0.5, legend: "panels", mergeLegends: false, legendStyle: null };
// Where the legends of the panels go: each in its panel, or all together in a legend area of the figure.
export const LEGEND_AREAS = ["panels", "right", "bottom"];

export function normalizeFigure(f = {}) {
  const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : Number(v));
  const st = f.legendStyle ?? {};
  const legendStyle = { textSize: num(st.textSize), titleSize: num(st.titleSize), spacing: st.spacing === 0 ? 0 : num(st.spacing) };
  return {
    arrange: f.arrange === "vertical" ? "vertical" : "horizontal",
    split: clampSplit(f.split ?? 0.5),
    legend: LEGEND_AREAS.includes(f.legend) ? f.legend : "panels",
    mergeLegends: !!f.mergeLegends,
    legendStyle: Object.values(legendStyle).some((v) => v != null) ? legendStyle : null,
  };
}

const sameRgb = (a, b) => [0, 1, 2].every((i) => a[i] === b[i]);

// Categorical legends of the same title whose shared categories have the same colours (opacity aside) become one legend
// with the categories of all (in order of appearance); any other legend is kept as it is.
export function mergeLegends(list) {
  const out = [];
  for (const lg of list) {
    const into = lg.kind === "discrete" ? out.find((o) => o.kind === "discrete" && o.title === lg.title && lg.items.every((i) => o.items.every((j) => j.label !== i.label || sameRgb(i.rgba, j.rgba)))) : null;
    if (!into) {
      out.push({ ...lg, items: lg.items ? [...lg.items] : lg.items });
      continue;
    }
    for (const i of lg.items) if (!into.items.some((j) => j.label === i.label)) into.items.push(i);
    into.panels = [...(into.panels ?? [into.panel]), lg.panel];
  }
  return out;
}
// Points per curve when a link is drawn as a polyline (hit testing); exports write the cubic itself.
const CURVE_STEPS = 24;

export const clampSplit = (s) => Math.min(SPLIT_RANGE[1], Math.max(SPLIT_RANGE[0], Number.isFinite(s) ? s : 0.5));

// Rectangles of the panels in a W × H figure; the divider of width `gap` lies between them.
export function panelRects(W, H, { arrange = "horizontal", split = 0.5 } = {}, count = 2, gap = 0) {
  if (count < 2) return [{ x: 0, y: 0, w: W, h: H }];
  const s = clampSplit(split);
  if (arrange === "vertical") {
    const h0 = Math.round((H - gap) * s);
    return [
      { x: 0, y: 0, w: W, h: h0 },
      { x: 0, y: h0 + gap, w: W, h: Math.max(0, H - h0 - gap) },
    ];
  }
  const w0 = Math.round((W - gap) * s);
  return [
    { x: 0, y: 0, w: w0, h: H },
    { x: w0 + gap, y: 0, w: Math.max(0, W - w0 - gap), h: H },
  ];
}

// A panel rectangle on the canvas page (W × H) cut back so that it ends `gap` before the gathered legend area of size
// `box` at the right or bottom page edge; a rectangle that already leaves that room is kept (as canvas_reserve_legend()).
export function reserveLegend(r, box, position, W, H, gap) {
  if (!box) return r;
  if (position === "right") {
    const limit = W - box.w - gap;
    if (r.x + r.w > limit) return { ...r, w: Math.max(1, limit - r.x) };
  } else if (position === "bottom") {
    const limit = H - box.h - gap;
    if (r.y + r.h > limit) return { ...r, h: Math.max(1, limit - r.y) };
  }
  return r;
}

// Index of identifiers: the first position of each key, and the keys given more than once (these cannot be linked).
export function keyIndex(keys) {
  const map = new Map();
  const duplicates = new Set();
  keys.forEach((k, i) => {
    if (k == null || k === "") return;
    if (map.has(k)) duplicates.add(k);
    else map.set(k, i);
  });
  return { map, duplicates };
}

// Tip labels of a tree as link keys.
export function tipKeys(tree) {
  const out = new Array(tree.n);
  for (let v = 0; v < tree.n; v++) out[v] = labelOf(tree, v);
  return out;
}

const cellKey = (col, i) => keyString(col.type, col.values[i]);

// Reads the relation table: one row per link, `from` and `to` name the objects of the two panels. Rows with a missing
// identifier and repeated rows are reported with their 1-based row numbers; repeated rows are linked once.
export function readRelations(table, fromCol, toCol) {
  const cols = new Map(table.columns.map((c) => [c.name, c]));
  const missingCols = [fromCol, toCol].filter((c) => !cols.has(c));
  if (missingCols.length) return { error: "columns", columns: missingCols };
  if (fromCol === toCol) return { error: "sameColumn", columns: [fromCol] };
  const a = cols.get(fromCol);
  const b = cols.get(toCol);
  const pairs = [];
  const rows = [];
  const missing = [];
  const repeated = [];
  const seen = new Set();
  for (let i = 0; i < table.nrow; i++) {
    const from = cellKey(a, i);
    const to = cellKey(b, i);
    if (from == null || from === "" || to == null || to === "") {
      missing.push(i + 1);
      continue;
    }
    const sig = `${from}\u0000${to}`;
    if (seen.has(sig)) {
      repeated.push(i + 1);
      continue;
    }
    seen.add(sig);
    pairs.push([from, to]);
    rows.push(i + 1);
  }
  return { pairs, rows, missing, repeated, nrow: table.nrow };
}

// Matches relation pairs to the objects of both panels. A key absent from its panel, or naming several objects, leaves
// the relation unlinked and is reported; nothing is dropped silently.
export function matchLinks(pairs, fromIndex, toIndex) {
  const from = [];
  const to = [];
  const rel = [];
  const unmatchedFrom = new Set();
  const unmatchedTo = new Set();
  const ambiguousFrom = new Set();
  const ambiguousTo = new Set();
  pairs.forEach(([a, b], k) => {
    let ok = true;
    if (fromIndex.duplicates.has(a)) (ambiguousFrom.add(a), (ok = false));
    else if (!fromIndex.map.has(a)) (unmatchedFrom.add(a), (ok = false));
    if (toIndex.duplicates.has(b)) (ambiguousTo.add(b), (ok = false));
    else if (!toIndex.map.has(b)) (unmatchedTo.add(b), (ok = false));
    if (!ok) return;
    from.push(fromIndex.map.get(a));
    to.push(toIndex.map.get(b));
    rel.push(k);
  });
  return {
    from: Int32Array.from(from),
    to: Int32Array.from(to),
    rel: Int32Array.from(rel),
    unmatchedFrom: [...unmatchedFrom],
    unmatchedTo: [...unmatchedTo],
    ambiguousFrom: [...ambiguousFrom],
    ambiguousTo: [...ambiguousTo],
  };
}

// Control points of a link from a to b: a cubic that leaves each end along the arrangement axis; `curvature` 0 is straight.
export function linkCubic(ax, ay, bx, by, arrange, shape, curvature) {
  if (shape !== "curve" || !curvature) return [ax, ay, ax, ay, bx, by, bx, by];
  const k = Math.max(0, Math.min(1, curvature));
  if (arrange === "vertical") {
    const d = (by - ay) * k;
    return [ax, ay, ax, ay + d, bx, by - d, bx, by];
  }
  const d = (bx - ax) * k;
  return [ax, ay, ax + d, ay, bx - d, by, bx, by];
}

export function cubicPoints(c, steps = CURVE_STEPS) {
  const out = new Float32Array((steps + 1) * 2);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const w0 = u * u * u;
    const w1 = 3 * u * u * t;
    const w2 = 3 * u * t * t;
    const w3 = t * t * t;
    out[i * 2] = w0 * c[0] + w1 * c[2] + w2 * c[4] + w3 * c[6];
    out[i * 2 + 1] = w0 * c[1] + w1 * c[3] + w2 * c[5] + w3 * c[7];
  }
  return out;
}

export function inRect(r, x, y) {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

export function normalizeLinkStyle(style = {}) {
  const s = { ...LINK_DEFAULT, ...style };
  return {
    show: s.show !== false,
    shape: LINK_SHAPES.includes(s.shape) ? s.shape : LINK_DEFAULT.shape,
    color: typeof s.color === "string" ? s.color : LINK_DEFAULT.color,
    linewidth: Number.isFinite(Number(s.linewidth)) && Number(s.linewidth) > 0 ? Number(s.linewidth) : LINK_DEFAULT.linewidth,
    alpha: Number.isFinite(Number(s.alpha)) ? Math.min(1, Math.max(0, Number(s.alpha))) : LINK_DEFAULT.alpha,
    curvature: Number.isFinite(Number(s.curvature)) ? Math.min(1, Math.max(0, Number(s.curvature))) : LINK_DEFAULT.curvature,
    mode: s.mode === "all" ? "all" : "auto",
    filter: typeof s.filter === "string" ? s.filter : "",
    linetype: LINK_LINETYPES.includes(s.linetype) ? s.linetype : LINK_DEFAULT.linetype,
    colorBy: typeof s.colorBy === "string" ? s.colorBy : "",
    palette: s.palette == null || typeof s.palette === "string" || typeof s.palette === "object" ? s.palette ?? null : null,
    naColor: typeof s.naColor === "string" ? s.naColor : LINK_DEFAULT.naColor,
  };
}


// Colour of each matched link from a column of the relation table (the row of the link): a numeric column on a
// continuous palette over the range of the linked rows, any other column by category in order of first appearance;
// missing values take `naColor`. Null when no column is mapped.
export function linkColors(table, match, rows, style) {
  const col = style.colorBy ? table?.columns.find((c) => c.name === style.colorBy) : null;
  if (!col) return null;
  const cells = Array.from(match.rel, (k) => col.values[rows[k] - 1]);
  const missing = (v) => v == null || v === "" || (typeof v === "number" && !Number.isFinite(v));
  if (col.type === "num") {
    const finite = cells.filter((v) => !missing(v));
    const lo = Math.min(...finite);
    const hi = Math.max(...finite);
    const ramp = rampColors(paletteColors(style.palette, DEFAULT_CONTINUOUS), 256);
    return cells.map((v) => (missing(v) ? style.naColor : hexOf(rampAt(ramp, hi > lo ? (v - lo) / (hi - lo) : 0.5))));
  }
  const levels = [...new Set(cells.filter((v) => !missing(v)).map(String))];
  const cols = discreteColors(style.palette, levels.length, levels);
  const by = new Map(levels.map((l, i) => [l, hexOf(cols[i])]));
  return cells.map((v) => (missing(v) ? style.naColor : by.get(String(v))));
}

// ---- Figure documents ----
// A figure project (version 5) holds the datasets of the figure once, its panels (each a version-2 tree project or an R
// plot, or a map panel) and the links. Panels refer to datasets by id: a tree project lists its tables as references
// { id, ref, joinOpts }, a map its source { dataset, spec }, a link its `dataset`. A version-2 or R-plot project is a
// figure of one tree panel; version 3 kept a copy of each table in the panel or link that read it (see migrateFigure()).
// From version 5 `figure.canvas` holds the fixed-size canvas (off unless set; see canvas.js) and `viewport` the scale and
// offset the canvas was shown with.

export function isFigureDoc(doc) {
  return doc?.kind === "figure" && doc?.version >= 3 && doc?.version <= FIGURE_VERSION;
}

export function figureOf(doc) {
  if (isFigureDoc(doc)) return doc;
  return { kind: "figure", version: FIGURE_VERSION, figure: { ...FIGURE_DEFAULT }, datasets: [], panels: [{ id: "tree1", type: "tree", project: doc }], links: [], ui: doc.ui ?? {} };
}

// Version 3 → 4: the tables of map panels and links become datasets of the figure; tables inside tree projects stay
// there (they are taken into the figure's datasets when the panel is restored). Version 4 → 5: no canvas (free view).
export function migrateFigure(doc) {
  if (doc.version === 4) return { ...doc, version: FIGURE_BASE_VERSION, minReader: FIGURE_BASE_VERSION };
  if (doc.version !== 3) return doc;
  const datasets = [];
  const ids = new Set();
  const add = (base, src) => {
    let id = base;
    for (let k = 2; ids.has(id); k++) id = `${base}_${k}`;
    ids.add(id);
    datasets.push({ id, name: src.name ?? null, file: src.name ?? null, format: src.format ?? null, ...(src.builtin ? { builtin: src.builtin } : {}), ...(src.expr ? { expr: src.expr } : {}), table: src.table });
    return id;
  };
  const panels = doc.panels.map((p) => {
    const src = p.type === "map" ? p.project?.map?.source : null;
    if (!src?.table) return p;
    const { table, name, format, builtin, expr, ...rest } = src;
    return { ...p, project: { ...p.project, map: { ...p.project.map, source: { ...rest, dataset: add(`${p.id}_data`, src) } } } };
  });
  const links = (doc.links ?? []).map((l) => {
    if (!l.table) return l;
    const { table, name, format, expr, ...rest } = l;
    return { ...rest, dataset: add("relations", l) };
  });
  return migrateFigure({ ...doc, version: 4, datasets, panels, links });
}

export function checkFigure(doc, fail) {
  const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  if (!isObj(doc.figure) || !Array.isArray(doc.panels) || !Array.isArray(doc.links ?? []) || !Array.isArray(doc.datasets ?? [])) fail("missingField", { field: "figure" });
  if (!doc.panels.length || doc.panels.length > MAX_PANELS) fail("badFigure", { reason: "panels" });
  const ids = new Set();
  for (const p of doc.panels) {
    if (!isObj(p) || typeof p.id !== "string" || !p.id || ids.has(p.id)) fail("badFigure", { reason: "panelId" });
    if (!PANEL_TYPES.includes(p.type)) fail("badFigure", { reason: "panelType", type: p.type });
    if (p.project != null && !isObj(p.project)) fail("badFigure", { reason: "panel", id: p.id });
    ids.add(p.id);
  }
  for (const l of doc.links ?? []) {
    if (!isObj(l) || !ids.has(l.from) || !ids.has(l.to) || l.from === l.to) fail("badFigure", { reason: "link" });
    if (typeof l.fromCol !== "string" || typeof l.toCol !== "string" || typeof l.dataset !== "string") fail("badFigure", { reason: "linkTable" });
  }
  if (!ARRANGES.includes(doc.figure.arrange ?? "horizontal")) fail("badFigure", { reason: "arrange" });
}
