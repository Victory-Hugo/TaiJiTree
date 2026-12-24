// Peripheral annotation layers (add_extra_heatmap / tile / bar / point / tip_connect_line / boxplot / violin): data joining, track layout, colour scales and geometry.
// Rules match R/add_extra_layers.R: tree depth D is the root-to-farthest-tip distance; tracks run from the inside out by number,
// r0 = outer edge of the previous track (D for the first) + gap * D, r1 = r0 + width * D; each tip owns one slot
// (row +/- 0.5 in linear layouts, angle +/- half a slot in polar layouts); layers on the same numeric track share one scale.
import { labelOf, idOf } from "./model.js";
import { keyString } from "./table.js";
import { guessKey } from "./meta.js";
import { paletteColors, rampColors, rampAt, rampAtShared, discreteColors, hexRgba, levelsOf, DEFAULT_CONTINUOUS } from "./colormap.js";
import { axisTicks, fitTicks } from "./ticks.js";
import { HIDDEN_Y } from "./geometry.js";
import { GG_PT } from "./styles.js";
import { fontCss } from "./fonts.js";
import { LINEWIDTH_PX } from "./annotations.js";
import { LINETYPES, linetypeName } from "./linetypes.js";
import { violinDensity, violinQuantiles, violinWidths, violinWidthAt, saturate, VIOLIN_POINTS, VIOLIN_SCALES } from "./violin.js";
import { ridgeShade, RIDGE_SIDES, RIDGE_GRADIENTS, RIDGE_POINTS } from "./ridge.js";

const TAU = 2 * Math.PI;
const PT_PX = 96 / 72;

export const EXTRA_TYPES = ["extra_heatmap", "extra_tile", "extra_absolute_bar", "extra_relative_bar", "extra_point", "extra_line", "extra_boxplot", "extra_violin", "extra_ridge"];
export const EXTRA_LAYOUTS = ["inward_circular", "rectangular", "slanted", "dendrogram", "circular", "fan", "radial"];
export const EXTRA = {
  gap: 0.05,
  cellWidth: 0.08,
  valueWidth: 0.3,
  barFill: 0.9,
  textPt: 5,
  arcStep: TAU / 360,
  gridColor: "#D9D9D9",
  gridLinewidth: 0.2,
  axisLinewidth: 0.3,
  naColor: "#E5E5E5",
  barColor: "#4682B4",
  pointColor: "#000000",
  lineColor: "#4682B4",
  boxFill: "#4682B4",
  boxColor: "#4D4D4D",
  mappedNa: "#7F7F7F",
  staple: 0.8,
  medianFatten: 2,
  outlierSize: 0.5,
  tickPx: 4,
};
export const isExtra = (type) => EXTRA_TYPES.includes(type);
export const extraLayoutOk = (layout) => EXTRA_LAYOUTS.includes(layout);
const VALUE_TYPES = ["extra_absolute_bar", "extra_relative_bar", "extra_point", "extra_line", "extra_boxplot", "extra_violin", "extra_ridge"];
// Ridges draw on an outer track, or in a panel beside an unrooted tree, which has no outer tip edge ("auto" picks by layout).
export const RIDGE_PANEL_LAYOUTS = ["ape"];
export const ridgePlacement = (layout, p) => (p.placement === "track" || p.placement === "panel" ? p.placement : RIDGE_PANEL_LAYOUTS.includes(layout) ? "panel" : "track");
const inPanel = (app, layer) => layer.type === "extra_ridge" && ridgePlacement(app.layout, layer.params) === "panel";
const isValueType = (type) => VALUE_TYPES.includes(type);

const fail = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });
const EXAMPLES = 5;
// Share of the panel width kept free right of a ridge panel for its tip labels when fitting the view.
const PANEL_LABEL_ROOM = 0.15;
// Most fill vertices of one ridge layer; denser curves are drawn with fewer points (the records keep all of them).
export const RIDGE_VERTEX_BUDGET = 12e6;

// ---- Data ----

// Dataset: { id, name, expr, file, format, sheet, table: { columns: [{ name, type, values, levels? }], nrow } }.
function tableColumn(c) {
  if (c.type === "num") return { kind: "num", num: Float64Array.from(c.values, (x) => (x == null || x === "NA" ? NaN : Number(x))) };
  const str = c.values.map((x) => (x == null ? null : c.type === "lgl" ? (x === true || x === "TRUE" ? "TRUE" : "FALSE") : String(x)));
  return { kind: "cat", str, levels: c.levels ?? null };
}

// Data frame of rows: the tip of each row (-1 if unmatched) and a function that gets a column by name.
function treeFrame(app) {
  const { tree, meta } = app;
  const n = tree.n;
  const node = new Int32Array(n);
  for (let i = 0; i < n; i++) node[i] = i;
  const col = (name) => {
    const c = meta?.columns.get(name);
    if (!c || c.kind === "range") return null;
    return c.kind === "num" ? { kind: "num", num: c.num.subarray(0, n) } : { kind: "cat", str: c.str.slice(0, n), levels: c.levels ?? null };
  };
  const names = meta ? [...meta.columns].filter(([, c]) => c.kind !== "range").map(([k]) => k) : [];
  return { n, node, col, names, unmatched: [] };
}

// The key index depends only on the tree and the key kind, so layers sharing a tree reuse it.
const tipKeyCache = new WeakMap();
function tipKeys(tree, treeBy) {
  const kind = treeBy === "node" ? "node" : "label";
  let per = tipKeyCache.get(tree);
  if (!per) tipKeyCache.set(tree, (per = {}));
  return (per[kind] ??= buildTipKeys(tree, kind));
}

function buildTipKeys(tree, treeBy) {
  const keys = new Map();
  const dup = new Set();
  for (let v = 0; v < tree.n; v++) {
    const k = treeBy === "node" ? String(idOf(tree, v)) : labelOf(tree, v);
    if (k == null || k === "") continue;
    if (keys.has(k)) dup.add(k);
    else keys.set(k, v);
  }
  return { keys, dup };
}

// As R's extra_layer_data(): each row is joined to a tip by an explicit key, one-to-many allowed; unmatched rows are reported and not drawn.
// Converted columns and the row-to-tip match depend only on the table (and tree), so layers on the same dataset share them.
const tableCache = new WeakMap();
function tableFrame(app, ds, treeBy, dataBy) {
  const { tree } = app;
  const table = ds.table;
  let shared = tableCache.get(table);
  if (!shared || shared.tree !== tree) tableCache.set(table, (shared = { tree, cols: new Map(), joins: new Map() }));
  const joinKey = `${treeBy}\0${dataBy}`;
  const hit = shared.joins.get(joinKey);
  const join = hit ?? joinRows(tree, table, treeBy, dataBy);
  if (!hit) shared.joins.set(joinKey, join);
  if (join.error) throw join.error;
  const col = (name) => {
    if (!shared.cols.has(name)) {
      const c = table.columns.find((x) => x.name === name);
      shared.cols.set(name, c ? tableColumn(c) : null);
    }
    return shared.cols.get(name);
  };
  return { n: table.nrow, node: join.node, col, names: table.columns.map((c) => c.name), unmatched: join.unmatched, rows: table.nrow };
}

export function joinRows(tree, table, treeBy, dataBy) {
  const keyCol = table.columns.find((c) => c.name === dataBy);
  if (!keyCol) return { error: fail("dataBy", { column: dataBy }) };
  const { keys, dup } = tipKeys(tree, treeBy);
  const node = new Int32Array(table.nrow).fill(-1);
  const unmatched = [];
  const dupHit = new Set();
  for (let i = 0; i < table.nrow; i++) {
    const k = keyString(keyCol.type, keyCol.values[i]);
    const v = k == null ? undefined : keys.get(k);
    if (v === undefined) unmatched.push(k ?? "NA");
    else {
      if (dup.has(k)) dupHit.add(k);
      node[i] = v;
    }
  }
  if (dupHit.size) return { error: fail("treeDup", { examples: [...dupHit].slice(0, EXAMPLES) }) };
  if (unmatched.length === table.nrow) return { error: fail("noMatch") };
  return { node, unmatched };
}

export function datasetOf(app, id) {
  return id == null ? null : app.extraData?.get(id) ?? null;
}

// Data frame of a layer; with empty data the joined tree data are used.
export function frameOf(app, p) {
  if (p.data == null) return treeFrame(app);
  const ds = datasetOf(app, p.data);
  if (!ds) throw fail("noData");
  let { treeBy, dataBy } = p;
  if (!dataBy) {
    const g = guessKey(app.tree, ds.table);
    treeBy = g.treeBy;
    dataBy = g.dataBy;
  }
  return tableFrame(app, ds, treeBy ?? "label", dataBy);
}

// Column names and types a layer can choose from (no join).
export function frameColumns(app, p) {
  if (p.data == null) return app.meta ? [...app.meta.columns].filter(([, c]) => c.kind !== "range").map(([name, c]) => ({ name, kind: c.kind === "num" ? "num" : "cat" })) : [];
  const ds = datasetOf(app, p.data);
  return ds ? ds.table.columns.map((c) => ({ name: c.name, kind: c.type === "num" ? "num" : "cat" })) : [];
}

const needCol = (f, name, arg) => {
  if (!name) throw fail("needColumn", { arg });
  const c = f.col(name);
  if (!c) throw fail("missingColumn", { arg, column: name });
  return c;
};
const valueAt = (c, i) => (c.kind === "num" ? (Number.isNaN(c.num[i]) ? null : c.num[i]) : c.str[i]);

// ---- Records ----

// Tile records: one value per visible tip and variable (null for missing data); same wide / long table rules as extra_long_records().
function cellRecords(app, layer, f) {
  const p = layer.params;
  const tile = layer.type === "extra_tile";
  const { tree } = app;
  let columns = p.columns?.length ? p.columns : null;
  const long = !!p.variable;
  if (columns && (long || p.value)) throw fail("mixedFormat");
  if (long && !p.value) throw fail("longNeedsValue");
  if (!columns && !long) {
    if (tile && p.value) columns = [p.value];
    else throw fail("needColumns");
  }
  let variables;
  let cellOf;
  let kind;
  let levels = null;
  let title;
  if (columns) {
    const cols = columns.map((name) => needCol(f, name, "columns"));
    const rowOf = new Int32Array(tree.N).fill(-1);
    const dup = new Set();
    for (let i = 0; i < f.n; i++) {
      const v = f.node[i];
      if (v < 0) continue;
      if (rowOf[v] >= 0) dup.add(labelOf(tree, v));
      rowOf[v] = i;
    }
    if (dup.size) throw fail("wideDup", { examples: [...dup].slice(0, EXAMPLES) });
    const kinds = new Set(cols.map((c) => c.kind));
    if (kinds.size > 1 && !tile) throw fail("mixedKinds");
    kind = tile ? "cat" : cols[0].kind;
    if (cols.every((c) => c.levels)) levels = [...new Set(cols.flatMap((c) => c.levels))];
    variables = columns;
    title = columns.length === 1 ? columns[0] : "value";
    cellOf = (v, j) => {
      const i = rowOf[v];
      if (i < 0) return null;
      const x = valueAt(cols[j], i);
      return x == null ? null : tile && cols[j].kind === "num" ? numString(x) : x;
    };
  } else {
    const varCol = needCol(f, p.variable, "variable");
    const valCol = needCol(f, p.value, "value");
    const names = [];
    const index = new Map();
    for (let i = 0; i < f.n; i++) {
      if (f.node[i] < 0) continue;
      const s = valueAt(varCol, i);
      if (s == null) throw fail("variableNA");
      const key = varCol.kind === "num" ? numString(s) : s;
      if (!index.has(key)) {
        index.set(key, names.length);
        names.push(key);
      }
    }
    variables = varCol.levels ? varCol.levels.filter((l) => index.has(l)) : names;
    const order = new Map(variables.map((name, j) => [name, j]));
    const cell = new Map();
    const dup = [];
    for (let i = 0; i < f.n; i++) {
      const v = f.node[i];
      if (v < 0) continue;
      const s = valueAt(varCol, i);
      const j = order.get(varCol.kind === "num" ? numString(s) : s);
      const key = v * variables.length + j;
      if (cell.has(key)) dup.push(`${labelOf(tree, v)} / ${variables[j]}`);
      cell.set(key, i);
    }
    if (dup.length) throw fail("cellDup", { examples: dup.slice(0, EXAMPLES) });
    kind = tile ? "cat" : valCol.kind;
    levels = valCol.levels ?? null;
    title = p.value;
    cellOf = (v, j) => {
      const i = cell.get(v * variables.length + j);
      if (i === undefined) return null;
      const x = valueAt(valCol, i);
      return x == null ? null : tile && valCol.kind === "num" ? numString(x) : x;
    };
  }
  if (kind !== "num" && p.limits) throw fail("limitsDiscrete");
  return { variables, cellOf, kind, levels, title, defaultWidth: EXTRA.cellWidth * variables.length };
}

// R's as.character() (15 significant digits).
function numString(x) {
  return keyString("num", x);
}

// Bars: start and end of each record along the value axis and as fractions of the slot, as in extra_bar_records(); relative bars first divide each tip's values by its total.
function barRecords(app, layer, f) {
  const p = layer.params;
  const valCol = needCol(f, p.value, "value");
  if (valCol.kind !== "num") throw fail("notNumeric", { column: p.value });
  const colorCol = p.colorField ? needCol(f, p.colorField, "color") : null;
  const continuous = colorCol?.kind === "num";
  const relative = layer.type === "extra_relative_bar";
  const position = relative ? "stack" : p.position;
  if (continuous && position === "dodge") throw fail("dodgeContinuous");
  const rows = [];
  let missing = 0;
  for (let i = 0; i < f.n; i++) {
    if (f.node[i] < 0) continue;
    const x = valCol.num[i];
    if (!Number.isFinite(x)) {
      missing++;
      continue;
    }
    rows.push(i);
  }
  let val = valCol.num;
  if (relative) {
    const total = new Map();
    for (const i of rows) {
      if (val[i] < 0) throw fail("relativeNegative");
      total.set(f.node[i], (total.get(f.node[i]) ?? 0) + val[i]);
    }
    val = Float64Array.from(val);
    const kept = rows.filter((i) => total.get(f.node[i]) > 0);
    missing += rows.length - kept.length;
    for (const i of kept) val[i] /= total.get(f.node[i]);
    rows.splice(0, rows.length, ...kept);
  }
  const groupOf = (i) => (colorCol ? valueAt(colorCol, i) : null);
  const levels = colorCol && !continuous ? discreteLevels(colorCol, rows) : [];
  const levelIndex = new Map(levels.map((l, k) => [l, k + 1]));
  const m = rows.length;
  const rec = { node: new Int32Array(m), start: new Float64Array(m), end: new Float64Array(m), slot0: new Float64Array(m), slot1: new Float64Array(m).fill(1), group: new Array(m) };
  const gi = new Int32Array(m);
  let anyNA = false;
  rows.forEach((i, r) => {
    rec.node[r] = f.node[i];
    rec.group[r] = groupOf(i);
    if (colorCol && !continuous) {
      const k = rec.group[r] == null ? 0 : levelIndex.get(rec.group[r]);
      gi[r] = k;
      if (!k) anyNA = true;
    } else gi[r] = 1;
  });
  if (position === "dodge") {
    const slots = Math.max(1, levels.length + (anyNA ? 1 : 0));
    const seen = new Set();
    rows.forEach((i, r) => {
      const g = gi[r] || slots;
      const key = rec.node[r] * (slots + 1) + g;
      if (seen.has(key)) throw fail("dodgeDup");
      seen.add(key);
      rec.end[r] = val[i];
      rec.slot0[r] = (g - 1) / slots;
      rec.slot1[r] = g / slots;
    });
  } else {
    const ord = rows.map((_, r) => r);
    const rank = (r) => (gi[r] === 0 ? levels.length + 1 : gi[r]);
    ord.sort((a, b) => rec.node[a] - rec.node[b] || rank(a) - rank(b) || a - b);
    let last = -1;
    let pos = 0;
    let neg = 0;
    for (const r of ord) {
      if (rec.node[r] !== last) {
        pos = neg = 0;
        last = rec.node[r];
      }
      const x = val[rows[r]];
      if (x >= 0) {
        rec.start[r] = pos;
        pos += x;
        rec.end[r] = pos;
      } else {
        rec.start[r] = neg;
        neg += x;
        rec.end[r] = neg;
      }
    }
  }
  let lo = 0;
  let hi = 0;
  for (let r = 0; r < m; r++) {
    lo = Math.min(lo, rec.start[r], rec.end[r]);
    hi = Math.max(hi, rec.start[r], rec.end[r]);
  }
  return { rec, count: m, missing, span: [lo, hi], colorKind: colorCol ? (continuous ? "num" : "cat") : null, levels: colorCol?.levels ?? null, defaultWidth: EXTRA.valueWidth };
}

function discreteLevels(col, rows) {
  const seen = new Set();
  for (const i of rows) {
    const s = valueAt(col, i);
    if (s != null) seen.add(s);
  }
  return levelsOf({ levels: col.levels }, { seen });
}

function pointRecords(app, layer, f) {
  const p = layer.params;
  const valCol = needCol(f, p.value, "value");
  if (valCol.kind !== "num") throw fail("notNumeric", { column: p.value });
  const colorCol = p.colorField ? needCol(f, p.colorField, "color") : null;
  const sizeCol = p.sizeField ? needCol(f, p.sizeField, "size") : null;
  if (sizeCol && sizeCol.kind !== "num") throw fail("notNumeric", { column: p.sizeField });
  const rows = [];
  let missing = 0;
  for (let i = 0; i < f.n; i++) {
    if (f.node[i] < 0) continue;
    if (!Number.isFinite(valCol.num[i])) missing++;
    else rows.push(i);
  }
  const m = rows.length;
  const rec = { node: new Int32Array(m), value: new Float64Array(m), color: colorCol ? new Array(m) : null, size: sizeCol ? new Float64Array(m) : null };
  let lo = Infinity;
  let hi = -Infinity;
  rows.forEach((i, r) => {
    rec.node[r] = f.node[i];
    rec.value[r] = valCol.num[i];
    lo = Math.min(lo, rec.value[r]);
    hi = Math.max(hi, rec.value[r]);
    if (colorCol) rec.color[r] = valueAt(colorCol, i);
    if (sizeCol) rec.size[r] = sizeCol.num[i];
  });
  return { rec, count: m, missing, span: [lo, hi], colorKind: colorCol ? colorCol.kind : null, levels: colorCol?.levels ?? null, defaultWidth: EXTRA.valueWidth };
}

// Lines: at most one value per group and tip (missing values stay NaN and break or are skipped according to na_action); as add_extra_tip_connect_line() in R.
function lineRecords(app, layer, f) {
  const p = layer.params;
  const valCol = needCol(f, p.value, "value");
  if (valCol.kind !== "num") throw fail("notNumeric", { column: p.value });
  const colorCol = p.colorField ? needCol(f, p.colorField, "color") : null;
  if (colorCol?.kind === "num") throw fail("lineContinuous");
  const groupField = p.group ?? p.colorField ?? null;
  const groupCol = groupField ? needCol(f, groupField, "group") : null;
  const rows = [];
  for (let i = 0; i < f.n; i++) if (f.node[i] >= 0) rows.push(i);
  const groupOf = (i) => {
    if (!groupCol) return "1";
    const g = valueAt(groupCol, i);
    if (g == null) throw fail("groupNA", { column: groupField });
    return groupCol.kind === "num" ? numString(g) : g;
  };
  const m = rows.length;
  const rec = { node: new Int32Array(m), value: new Float64Array(m), group: new Array(m) };
  const seen = new Set();
  const dup = [];
  const colorOf = new Map();
  let lo = Infinity;
  let hi = -Infinity;
  rows.forEach((i, r) => {
    rec.node[r] = f.node[i];
    rec.value[r] = valCol.num[i];
    rec.group[r] = groupOf(i);
    const key = `${rec.node[r]}\u0000${rec.group[r]}`;
    if (seen.has(key)) dup.push(labelOf(app.tree, rec.node[r]));
    seen.add(key);
    if (Number.isFinite(rec.value[r])) {
      lo = Math.min(lo, rec.value[r]);
      hi = Math.max(hi, rec.value[r]);
    }
    if (colorCol) {
      const c = valueAt(colorCol, i);
      if (colorOf.has(rec.group[r]) && colorOf.get(rec.group[r]) !== c) throw fail("colorPerGroup", { column: p.colorField });
      colorOf.set(rec.group[r], c);
    }
  });
  if (dup.length) throw fail("lineDup", { examples: [...new Set(dup)].slice(0, EXAMPLES) });
  const groups = groupCol ? levelsOf({ levels: groupCol.levels }, { seen: new Set(rec.group) }) : ["1"];
  const colorLevels = colorCol ? levelsOf({ levels: colorCol.levels }, { seen: new Set([...colorOf.values()].filter((x) => x != null)) }) : null;
  return { rec, count: m, groups, colorOf, colorLevels, span: [lo, hi], defaultWidth: EXTRA.valueWidth };
}

// R's quantile(type = 7), including the same rounding tolerance.
function quantile7(sorted, prob) {
  const n = sorted.length;
  const index = (n - 1) * prob;
  const fuzz = 4 * Number.EPSILON;
  const lo = Math.floor(index + fuzz);
  let h = index - lo;
  if (Math.abs(h) < fuzz) h = 0;
  const a = sorted[lo];
  const b = sorted[Math.min(n - 1, lo + 1)];
  return h === 0 ? a : (1 - h) * a + h * b;
}

// ggplot2::stat_boxplot(): hinges are the 25% / 75% quantiles, whiskers reach the farthest data within coef times the IQR (united with the hinges), points beyond are outliers.
export function boxStats(values, coef) {
  const y = Float64Array.from(values).sort();
  const q = [0, 0.25, 0.5, 0.75, 1].map((pr) => quantile7(y, pr));
  const iqr = q[3] - q[1];
  const low = q[1] - coef * iqr;
  const high = q[3] + coef * iqr;
  const outliers = [];
  let a = Math.min(q[1], q[2], q[3]);
  let b = Math.max(q[1], q[2], q[3]);
  for (const v of values) {
    if (v < low || v > high) outliers.push(v);
    else {
      a = Math.min(a, v);
      b = Math.max(b, v);
    }
  }
  if (outliers.length) [q[0], q[4]] = [a, b];
  return { stats: q, outliers };
}

const BOX_STATS = ["ymin", "lower", "middle", "upper", "ymax"];

// Boxplot: raw long tables follow stat_boxplot, precomputed tables map stats explicitly; as add_extra_boxplot() in R.
function boxRecords(app, layer, f) {
  const p = layer.params;
  const { tree } = app;
  const stats = p.stats ?? null;
  if (stats && p.value) throw fail("boxBoth");
  if (!stats && !p.value) throw fail("boxNeed");
  const fillCol = p.fillField ? needCol(f, p.fillField, "fill") : null;
  if (p.colorField && p.colorField !== p.fillField) throw fail("boxColor");
  const nodes = [];
  const rowsOf = new Map();
  for (let i = 0; i < f.n; i++) {
    const v = f.node[i];
    if (v < 0) continue;
    if (!rowsOf.has(v)) {
      rowsOf.set(v, []);
      nodes.push(v);
    }
    rowsOf.get(v).push(i);
  }
  const box = [];
  const outliers = [];
  let missing = 0;
  if (!stats) {
    const valCol = needCol(f, p.value, "value");
    if (valCol.kind !== "num") throw fail("notNumeric", { column: p.value });
    for (const v of nodes) {
      const ys = [];
      for (const i of rowsOf.get(v)) {
        const x = valCol.num[i];
        if (Number.isFinite(x)) ys.push(x);
        else missing++;
      }
      if (!ys.length) continue;
      const b = boxStats(ys, p.coef ?? 1.5);
      box.push({ node: v, q: b.stats, n: ys.length });
      for (const o of b.outliers) outliers.push({ node: v, value: o });
    }
    if (!box.length) throw fail("noValues");
  } else {
    const cols = BOX_STATS.map((k) => {
      if (!stats[k]) throw fail("statsNeed", { arg: k });
      const c = needCol(f, stats[k], k);
      if (c.kind !== "num") throw fail("notNumeric", { column: stats[k] });
      return c;
    });
    const dup = nodes.filter((v) => rowsOf.get(v).length > 1).map((v) => labelOf(tree, v));
    if (dup.length) throw fail("statsDup", { examples: dup.slice(0, EXAMPLES) });
    const bad = [];
    const unordered = [];
    for (const v of nodes) {
      const i = rowsOf.get(v)[0];
      const q = cols.map((c) => c.num[i]);
      if (q.some((x) => !Number.isFinite(x))) bad.push(labelOf(tree, v));
      else if (q.some((x, k) => k > 0 && x < q[k - 1])) unordered.push(labelOf(tree, v));
      else box.push({ node: v, q, n: null });
    }
    if (bad.length) throw fail("statsMissing", { examples: bad.slice(0, EXAMPLES) });
    if (unordered.length) throw fail("statsOrder", { examples: unordered.slice(0, EXAMPLES) });
    if (stats.outliers) {
      const oc = needCol(f, stats.outliers, "outliers");
      for (const v of nodes) {
        const raw = valueAt(oc, rowsOf.get(v)[0]);
        if (raw == null) continue;
        const parts = oc.kind === "num" ? [raw] : String(raw).split(/[,;]/).map((x) => x.trim()).filter(Boolean).map(Number);
        if (parts.some((x) => !Number.isFinite(x))) throw fail("outliersBad", { column: stats.outliers });
        for (const x of parts) outliers.push({ node: v, value: x });
      }
    }
  }
  let fill = null;
  if (fillCol) {
    fill = new Map();
    for (const v of nodes) {
      const vals = rowsOf.get(v).map((i) => valueAt(fillCol, i));
      if (vals.some((x) => x !== vals[0])) throw fail("perTip", { column: p.fillField });
      fill.set(v, vals[0]);
    }
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of box) {
    lo = Math.min(lo, b.q[0]);
    hi = Math.max(hi, b.q[4]);
  }
  if (p.outliers !== false) for (const o of outliers) {
    lo = Math.min(lo, o.value);
    hi = Math.max(hi, o.value);
  }
  return { box, outliers, fill, fillKind: fillCol?.kind ?? null, levels: fillCol?.levels ?? null, missing, span: [lo, hi], defaultWidth: EXTRA.valueWidth };
}

const VIOLIN_STATS = ["y", "density", "n"];

// Violin: kernel density per tip for raw long tables, density curves from stats for precomputed tables; as add_extra_violin() in R.
function violinRecords(app, layer, f) {
  const p = layer.params;
  const ridge = layer.type === "extra_ridge";
  const points = ridge ? p.points ?? 128 : VIOLIN_POINTS;
  if (ridge && !(Number.isInteger(points) && points >= RIDGE_POINTS.min && points <= RIDGE_POINTS.max)) throw fail("ridgePoints");
  const { tree } = app;
  const stats = p.stats ?? null;
  const scale = p.scale ?? "width";
  if (!VIOLIN_SCALES.includes(scale)) throw fail("violinScale");
  if (stats && p.value) throw fail("violinBoth");
  if (!stats && !p.value) throw fail("violinNeed");
  const fillCol = p.fillField ? needCol(f, p.fillField, "fill") : null;
  if (p.colorField && p.colorField !== p.fillField) throw fail("boxColor");
  const nodes = [];
  const rowsOf = new Map();
  for (let i = 0; i < f.n; i++) {
    const v = f.node[i];
    if (v < 0) continue;
    if (!rowsOf.has(v)) {
      rowsOf.set(v, []);
      nodes.push(v);
    }
    rowsOf.get(v).push(i);
  }
  const curves = [];
  const dropped = [];
  let missing = 0;
  if (!stats) {
    const valCol = needCol(f, p.value, "value");
    if (valCol.kind !== "num") throw fail("notNumeric", { column: p.value });
    let any = false;
    for (const v of nodes) {
      const ys = [];
      for (const i of rowsOf.get(v)) {
        const x = valCol.num[i];
        if (Number.isFinite(x)) ys.push(x);
        else missing++;
      }
      if (ys.length) any = true;
      if (ys.length < 2 || Math.min(...ys) === Math.max(...ys)) {
        if (ys.length) dropped.push(labelOf(tree, v));
        continue;
      }
      const d = violinDensity(ys, { bw: p.bw ?? "nrd0", adjust: p.adjust ?? 1, trim: p.trim !== false, points });
      curves.push({ node: v, y: d.y, density: d.density, n: ys.length });
    }
    if (!any) throw fail("noValues");
  } else {
    if (!stats.y) throw fail("statsNeed", { arg: "y" });
    if (!stats.density) throw fail("statsNeed", { arg: "density" });
    const yc = needCol(f, stats.y, "y");
    const dc = needCol(f, stats.density, "density");
    for (const c of [yc, dc]) if (c.kind !== "num") throw fail("notNumeric", { column: c === yc ? stats.y : stats.density });
    const nc = stats.n ? needCol(f, stats.n, "n") : null;
    if (nc && nc.kind !== "num") throw fail("notNumeric", { column: stats.n });
    const bad = new Set();
    const negative = new Set();
    for (const v of nodes) {
      for (const i of rowsOf.get(v)) {
        if (!Number.isFinite(yc.num[i]) || !Number.isFinite(dc.num[i])) bad.add(labelOf(tree, v));
        else if (dc.num[i] < 0) negative.add(labelOf(tree, v));
      }
    }
    if (bad.size) throw fail("statsMissing", { examples: [...bad].slice(0, EXAMPLES) });
    if (negative.size) throw fail("violinNegative", { examples: [...negative].slice(0, EXAMPLES) });
    if (!nc && scale === "count") throw fail("violinNeedN");
    if (nc) for (const v of nodes) for (const i of rowsOf.get(v)) if (!Number.isFinite(nc.num[i]) || nc.num[i] <= 0) throw fail("violinBadN");
    for (const v of nodes) {
      const rows = rowsOf.get(v).slice().sort((a, b) => yc.num[a] - yc.num[b]);
      const y = Float64Array.from(rows, (i) => yc.num[i]);
      const density = Float64Array.from(rows, (i) => dc.num[i]);
      if (nc && rows.some((i) => nc.num[i] !== nc.num[rows[0]])) throw fail("violinNVary", { examples: [labelOf(tree, v)] });
      if (rows.length < 2 || y[0] === y[y.length - 1] || Math.max(...density) <= 0) {
        dropped.push(labelOf(tree, v));
        continue;
      }
      curves.push({ node: v, y, density, n: nc ? nc.num[rows[0]] : null });
    }
  }
  if (!curves.length) throw fail(ridge ? "ridgeNone" : "violinNone");
  violinWidths(curves, scale);
  let fill = null;
  if (fillCol) {
    fill = new Map();
    for (const c of curves) {
      const vals = rowsOf.get(c.node).map((i) => valueAt(fillCol, i));
      if (vals.some((x) => x !== vals[0])) throw fail("perTip", { column: p.fillField });
      fill.set(c.node, vals[0]);
    }
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of curves) {
    lo = Math.min(lo, c.y[0]);
    hi = Math.max(hi, c.y[c.y.length - 1]);
  }
  return { curves, fill, fillKind: fillCol?.kind ?? null, levels: fillCol?.levels ?? null, missing, dropped, span: [lo, hi], defaultWidth: EXTRA.valueWidth };
}

// Identity tokens of the inputs (tree, joined data, tables, scene), so cached records and geometry are reused only
// while those objects are unchanged.
const tokens = new WeakMap();
let tokenCount = 0;
const tokenOf = (o) => {
  if (o == null || typeof o !== "object") return 0;
  if (!tokens.has(o)) tokens.set(o, ++tokenCount);
  return tokens.get(o);
};
const RECORD_KEYS = ["data", "treeBy", "dataBy", "columns", "variable", "value", "colorField", "sizeField", "position", "limits", "group", "stats", "coef", "fillField", "outliers", "scale", "trim", "bw", "adjust", "points"];
const cacheOf = (app) => (app.extraCache ??= new Map());

function recordsOf(app, layer) {
  const p = layer.params;
  const key = JSON.stringify([layer.type, tokenOf(app.tree), tokenOf(app.meta), tokenOf(datasetOf(app, p.data)), tokenOf(datasetOf(app, p.data)?.table), RECORD_KEYS.map((k) => p[k] ?? null)]);
  const hit = cacheOf(app).get(layer.id);
  if (hit?.recKey === key) {
    if (hit.recError) throw hit.recError;
    return hit.rec;
  }
  const entry = { recKey: key };
  cacheOf(app).set(layer.id, entry);
  try {
    entry.rec = buildRecords(app, layer);
  } catch (e) {
    entry.recError = e;
    throw e;
  }
  return entry.rec;
}

function buildRecords(app, layer) {
  const f = frameOf(app, layer.params);
  const build = { extra_absolute_bar: barRecords, extra_relative_bar: barRecords, extra_point: pointRecords, extra_line: lineRecords, extra_boxplot: boxRecords, extra_violin: violinRecords, extra_ridge: violinRecords }[layer.type] ?? cellRecords;
  const out = build(app, layer, f);
  out.unmatched = { count: f.unmatched.length, examples: [...new Set(f.unmatched)].slice(0, EXAMPLES) };
  const rows = f.rows ?? f.n;
  const seen = new Uint8Array(app.tree.n);
  let tips = 0;
  for (const v of f.node) if (v >= 0 && !seen[v]) { seen[v] = 1; tips++; }
  out.match = { rows, matched: rows - f.unmatched.length, tips, totalTips: app.tree.n };
  return out;
}

// ---- Tracks ----

// The value scale of relative bars is fixed to [0, 1].
const limitsOf = (layer) => (layer.type === "extra_relative_bar" ? [0, 1] : layer.params.limits);

const limitsConflict = (a, b) => !!a && !!b && (a[0] !== b[0] || a[1] !== b[1]);

// Visible peripheral layers get tracks in layer order (the order of calls in R code): an empty track takes the largest used number + 1.
// A shared track allows only numeric layers (bar, point, line, box) and width, gap and limits must not conflict with earlier members; conflicting layers are not drawn.
export function planTracks(app) {
  const entries = [];
  const maxTrack = [0, 0];
  for (const layer of app.layers) {
    if (!isExtra(layer.type) || !layer.visible) continue;
    let rec = null;
    let error = null;
    try {
      rec = recordsOf(app, layer);
    } catch (e) {
      error = { code: e.code ?? "invalid", ...e };
    }
    const p = layer.params;
    const panel = inPanel(app, layer);
    const track = p.track ?? maxTrack[+panel] + 1;
    if (!error) {
      for (const o of entries) {
        if (o.error || o.track !== track || o.panel !== panel) continue;
        const op = o.layer.params;
        if (!isValueType(layer.type) || !isValueType(o.layer.type)) error = { code: "trackShare", track };
        else if (p.width != null && op.width != null && p.width !== op.width) error = { code: "trackWidth", track };
        else if (p.gap != null && op.gap != null && p.gap !== op.gap) error = { code: "trackGap", track };
        else if (limitsConflict(limitsOf(layer), limitsOf(o.layer))) error = { code: "trackLimits", track };
        if (error) break;
      }
    }
    if (!error) maxTrack[+panel] = Math.max(maxTrack[+panel], track);
    entries.push({ layer, rec, error, track, panel });
  }
  const D = app.tree.maxX[app.tree.root] > 0 ? app.tree.maxX[app.tree.root] : 1;
  return { entries, tracks: trackLayout(entries.filter((e) => !e.panel), D), depth: D };
}

// Radial intervals and value scales of the tracks of `entries`, outwards from depth D.
function trackLayout(entries, D) {
  const tracks = new Map();
  let edge = D;
  const ids = [...new Set(entries.filter((e) => !e.error).map((e) => e.track))].sort((a, b) => a - b);
  for (const k of ids) {
    const members = entries.filter((e) => !e.error && e.track === k);
    const first = (key, fallback) => members.find((e) => e.layer.params[key] != null)?.layer.params[key] ?? fallback;
    const width = first("width", members[0].rec.defaultWidth);
    const gap = first("gap", EXTRA.gap);
    const r0 = edge + gap * D;
    const r1 = r0 + width * D;
    edge = r1;
    let limits = members.map((e) => limitsOf(e.layer)).find(Boolean) ?? null;
    if (!limits && isValueType(members[0].layer.type)) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const e of members) {
        if (!Number.isFinite(e.rec.span[0])) continue;
        lo = Math.min(lo, e.rec.span[0]);
        hi = Math.max(hi, e.rec.span[1]);
      }
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) [lo, hi] = [0, 1];
      if (lo === hi) [lo, hi] = [lo - 0.5, hi + 0.5];
      limits = [lo, hi];
    }
    tracks.set(k, { r0, r1, limits, width, gap });
  }
  return tracks;
}

// ---- Coordinates ----

// Tip axis: positions in R space (rows in linear layouts, theta = -phi in polar layouts) and half slot widths; project returns Studio world coordinates.
export function tipAxis(app) {
  const { scene, tree, lay } = app;
  const kind = scene.swap ? "dendrogram" : scene.iso ? "polar" : "linear";
  const rows = lay.rows;
  const half = kind !== "polar" ? 0.5 : scene.name === "fan" ? (TAU - scene.open) / Math.max(rows - 1, 1) / 2 : Math.PI / rows;
  const tips = [];
  for (let v = 0; v < tree.n; v++) if (!lay.hidden[v]) tips.push(v);
  const pos = new Float64Array(tree.n).fill(NaN);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of tips) {
    const x = kind === "polar" ? -scene.coords.phi[v] : lay.y[v];
    pos[v] = x;
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  const project = kind === "linear" ? (t, rr) => [rr, t] : kind === "dendrogram" ? (t, rr) => [t, rr] : (t, rr) => [rr * Math.cos(t), -rr * Math.sin(t)];
  // Same mapping as project(), written straight into a buffer without a temporary array per vertex.
  const put =
    kind === "linear" ? (out, o, t, rr) => { out[o] = rr; out[o + 1] = t; }
    : kind === "dendrogram" ? (out, o, t, rr) => { out[o] = t; out[o + 1] = rr; }
    : (out, o, t, rr) => { out[o] = rr * Math.cos(t); out[o + 1] = -rr * Math.sin(t); };
  // Direction outside the start edge (world coordinates, away from the slot).
  const start = lo - half;
  const away = kind === "linear" ? [0, -1] : kind === "dendrogram" ? [-1, 0] : [Math.sin(start), Math.cos(start)];
  return { kind, half, pos, tips, lo, hi, start, away, project, put, n: tree.n };
}

// Panel axis (ridges beside a tree without an outer tip edge): the visible tips in tree order from the top of the tree's
// box to its bottom, the value axis from the right edge of the box, with the box width as the depth of the tracks. As
// in R, the tip coordinate t grows upwards (world y = -t), so "positive" ridges rise towards the tip above and ridges
// are drawn from the bottom up. The value axis is drawn below the panel.
function panelAxis(app) {
  const { tree, lay } = app;
  const [x0, y0, x1, y1] = app.scene.geom.box;
  const tips = [];
  for (let v = 0; v < tree.n; v++) if (!lay.hidden[v]) tips.push(v);
  const k = tips.length;
  const step = y1 > y0 && k ? (y1 - y0) / k : 1;
  const pos = new Float64Array(tree.n).fill(NaN);
  tips.forEach((v, i) => (pos[v] = -(y0 + (i + 0.5) * step)));
  const project = (t, rr) => [x0 + rr, -t];
  const put = (out, o, t, rr) => {
    out[o] = x0 + rr;
    out[o + 1] = -t;
  };
  const lo = -(y0 + (k - 0.5) * step);
  const hi = -(y0 + 0.5 * step);
  return { kind: "panel", half: step / 2, pos, tips, lo, hi, start: lo - step / 2, away: [0, 1], project, put, n: tree.n, depth: x1 > x0 ? x1 - x0 : 1 };
}

// Triangle vertices of slot [a, b] x radial [r0, r1] (1-degree steps in polar layouts), written to out[o..]; returns the new write position.
const cellQuads = (axis, a, b) => (axis.kind === "polar" ? Math.max(1, Math.ceil((b - a) / EXTRA.arcStep - 1e-9)) : 1);

// Cells are columns of slot start / end and radial start / end, one entry per cell.
const makeCells = (n) => ({ n, a: new Float64Array(n), b: new Float64Array(n), r0: new Float64Array(n), r1: new Float64Array(n) });
const trimCells = (c, n) => (n === c.n ? c : { n, a: c.a.subarray(0, n), b: c.b.subarray(0, n), r0: c.r0.subarray(0, n), r1: c.r1.subarray(0, n) });

const corner = new Float64Array(8);
function writeCell(out, o, axis, k, a, b, r0, r1) {
  const put = axis.put;
  const q = corner;
  for (let j = 0; j < k; j++) {
    const t0 = a + ((b - a) * j) / k;
    const t1 = a + ((b - a) * (j + 1)) / k;
    put(q, 0, t0, r0);
    put(q, 2, t0, r1);
    put(q, 4, t1, r1);
    put(q, 6, t1, r0);
    out[o++] = q[0]; out[o++] = q[1]; out[o++] = q[2]; out[o++] = q[3]; out[o++] = q[4]; out[o++] = q[5];
    out[o++] = q[0]; out[o++] = q[1]; out[o++] = q[4]; out[o++] = q[5]; out[o++] = q[6]; out[o++] = q[7];
  }
  return o;
}

// Outline of one cell as line segments (4 floats each); returns the new write position.
function writeOutline(out, o, axis, k, a, b, r0, r1) {
  const put = axis.put;
  const line = (ta, ra, tb, rb) => {
    put(out, o, ta, ra);
    put(out, o + 2, tb, rb);
    o += 4;
  };
  for (let j = 0; j < k; j++) {
    const t0 = a + ((b - a) * j) / k;
    const t1 = a + ((b - a) * (j + 1)) / k;
    line(t0, r0, t1, r0);
    line(t0, r1, t1, r1);
  }
  line(a, r0, a, r1);
  line(b, r0, b, r1);
  return o;
}

function arcLines(axis, rr) {
  const out = [];
  const a = axis.lo - axis.half;
  const b = axis.hi + axis.half;
  const k = axis.kind === "polar" ? Math.max(1, Math.ceil((b - a) / EXTRA.arcStep - 1e-9)) : 1;
  for (const r of rr) {
    for (let j = 0; j < k; j++) {
      const p = axis.project(a + ((b - a) * j) / k, r);
      const q = axis.project(a + ((b - a) * (j + 1)) / k, r);
      out.push(p[0], p[1], q[0], q[1]);
    }
  }
  return out;
}

// ---- Colour scales ----

// Continuous: limits or the range of drawn values, values beyond limits take the end colour (oob = squish in R); categorical: factor levels or sorted values.
function scaleOf(kind, values, { palette, naColor, limits = null, levels = null }) {
  const na = hexRgba(naColor || EXTRA.naColor);
  if (kind === "num") {
    let lo = Infinity;
    let hi = -Infinity;
    for (const x of values) {
      if (x == null || !Number.isFinite(x)) continue;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    if (limits) [lo, hi] = limits;
    const ramp = rampColors(paletteColors(palette, DEFAULT_CONTINUOUS), 256);
    const span = hi - lo;
    const color = (x) => {
      if (x == null || !Number.isFinite(x)) return na;
      const t = span > 0 ? Math.min(1, Math.max(0, (x - lo) / span)) : 0.5;
      return rampAt(ramp, t);
    };
    // The same colours without an array per call; the result is valid until the next call.
    const colorShared = (x) => {
      if (x == null || !Number.isFinite(x)) return na;
      return rampAtShared(ramp, span > 0 ? Math.min(1, Math.max(0, (x - lo) / span)) : 0.5);
    };
    return { kind: "continuous", color, colorShared, lo, hi, ramp: rampColors(paletteColors(palette, DEFAULT_CONTINUOUS), 64), na };
  }
  const seen = new Set();
  let hasNA = false;
  for (const x of values) {
    if (x == null) hasNA = true;
    else seen.add(x);
  }
  const lv = levelsOf({ levels }, { seen });
  const cols = discreteColors(palette, lv.length, lv);
  const index = new Map(lv.map((l, i) => [l, i]));
  return { kind: "discrete", color: (x) => (x != null && index.has(x) ? cols[index.get(x)] : na), items: lv.map((label, i) => ({ label, rgba: cols[i] })), hasNA, na };
}

// The legend of a scale in the marks of a layer; null when no value is drawn, as when every tip is in a collapsed clade.
function glyphLegend(sc, title, glyph, stroke) {
  const legend = legendOfScale(sc, title);
  return legend && { ...legend, glyph, stroke };
}

function legendOfScale(sc, title) {
  if (sc.kind === "continuous") {
    if (!Number.isFinite(sc.lo) || !Number.isFinite(sc.hi)) return null;
    return { title, field: title, kind: "continuous", lo: sc.lo, hi: sc.hi, ramp: sc.ramp };
  }
  const items = sc.hasNA ? [...sc.items, { label: "NA", rgba: sc.na, na: true }] : sc.items;
  return items.length ? { title, field: title, kind: "discrete", items } : null;
}

// ---- Building ----

// Geometry of all peripheral layers: returns Map(layerId -> built); built holds fill (triangles and per-vertex colours), draws (grids and border lines),
// group (points), texts / axis (overlay text), legends, and error / warnings.
export function buildExtra(app) {
  const out = new Map();
  // Records and geometry of removed layers are released here, also when the last outer layer is gone.
  if (!app.layers.some((l) => isExtra(l.type))) {
    cacheOf(app).clear();
    return out;
  }
  if (!app.scene) {
    for (const l of app.layers) if (isExtra(l.type)) out.set(l.id, { error: { code: "layout" }, legends: [] });
    return out;
  }
  const ok = extraLayoutOk(app.layout);
  const plan = planTracks(app);
  for (const e of plan.entries) {
    if (!e.error && (e.panel ? ok || !app.scene.geom?.box : !ok)) e.error = { code: e.panel ? "ridgePanel" : "layout" };
  }
  const axis = ok ? tipAxis(app) : null;
  const panelEntries = plan.entries.filter((e) => e.panel && !e.error);
  const panel = panelEntries.length ? panelAxis(app) : null;
  const panelTracks = panel ? trackLayout(panelEntries, panel.depth) : null;
  // With every tip in a collapsed clade the tracks draw nothing and take no room. A panel widens the box of the tree.
  out.outer = axis?.tips.length ? Math.max(0, ...[...plan.tracks.values()].map((t) => t.r1)) : 0;
  if (panel?.tips.length) {
    const [x0, y0, , y1] = app.scene.geom.box;
    const right = Math.max(...[...panelTracks.values()].map((t) => t.r1));
    out.outer = [x0, y0, x0 + right * (1 + PANEL_LABEL_ROOM), y1];
  }
  for (const e of plan.entries) {
    if (e.error) {
      out.set(e.layer.id, { error: e.error, legends: [], track: e.track });
      continue;
    }
    const tr = (e.panel ? panelTracks : plan.tracks).get(e.track);
    const lane = e.panel ? panel : axis;
    // Geometry is rebuilt only when the layer, its track or the scene changed; other layers keep their buffers.
    const entry = cacheOf(app).get(e.layer.id);
    const geoKey = JSON.stringify([entry?.recKey, tokenOf(app.scene), tokenOf(app.lay), e.track, e.panel, tr, Object.fromEntries(Object.entries(e.layer.params).filter(([k]) => !k.startsWith("gui")))]);
    if (entry?.geoKey === geoKey) {
      out.set(e.layer.id, entry.built);
      continue;
    }
    const builder = { extra_absolute_bar: buildBars, extra_relative_bar: buildBars, extra_point: buildPoints, extra_line: buildLines, extra_boxplot: buildBoxes, extra_violin: buildViolins, extra_ridge: buildRidges }[e.layer.type] ?? buildCells;
    const b = builder(app, e, lane, tr);
    b.track = e.track;
    b.effectiveTrack = { track: e.track, width: tr.width, gap: tr.gap };
    b.limits = tr.limits;
    b.axisInfo = { away: lane.away };
    b.warnings = [];
    b.match = e.rec.match;
    if (e.rec.unmatched.count) b.warnings.push({ code: "unmatched", ...e.rec.unmatched });
    if (e.rec.missing) b.warnings.push({ code: "missingValue", count: e.rec.missing });
    if (e.rec.dropped?.length) b.warnings.push({ code: "violinDropped", count: e.rec.dropped.length, examples: e.rec.dropped.slice(0, EXAMPLES) });
    if (b.clipped) b.warnings.push({ code: { extra_absolute_bar: "clippedBars", extra_relative_bar: "clippedBars", extra_line: "clippedLine", extra_boxplot: "clippedBoxes", extra_violin: "clippedViolins", extra_ridge: "clippedRidges" }[e.layer.type] ?? "clippedPoints", count: b.clipped });
    if (b.openNote) b.warnings.push({ code: "notClosed" });
    if (b.thinned) b.warnings.push({ code: "ridgeThinned", count: b.thinned });
    if (entry) Object.assign(entry, { geoKey, built: b });
    out.set(e.layer.id, b);
  }
  const live = new Set(app.layers.map((l) => l.id));
  for (const id of cacheOf(app).keys()) if (!live.has(id)) cacheOf(app).delete(id);
  return out;
}

// Cell geometry depends only on the records, the scene and the track; colour, legend and border parameters reuse it.
// cells: quads per cell (polar cells are split into k quads), so exporters can write each cell as one polygon.
// Straight (linear and dendrogram) tracks have axis-aligned cells that are drawn as one instance each from two opposite
// corners (shape.rects, 16 bytes per cell); the triangle list `pos` (72 bytes per cell) is then built only when a
// consumer such as an exporter asks for it.
function shapeOf(app, e, axis, tr, make) {
  const entry = cacheOf(app).get(e.layer.id);
  const key = JSON.stringify([entry?.recKey, tokenOf(app.scene), tokenOf(app.lay), tr]);
  if (entry?.shapeKey === key) return entry.shape;
  const shape = make();
  const c = shape.cells;
  const expanded = (quads) => {
    let total = 0;
    for (let i = 0; i < c.n; i++) total += quads[i];
    const pos = new Float32Array(total * 12);
    let o = 0;
    for (let i = 0; i < c.n; i++) o = writeCell(pos, o, axis, quads[i], c.a[i], c.b[i], c.r0[i], c.r1[i]);
    return pos;
  };
  if (axis.kind === "polar") {
    const quads = new Int32Array(c.n);
    for (let i = 0; i < c.n; i++) quads[i] = cellQuads(axis, c.a[i], c.b[i]);
    Object.assign(shape, { pos: expanded(quads), quads, outline: null });
  } else {
    const rects = new Float32Array(c.n * 4);
    const q = corner;
    for (let i = 0; i < c.n; i++) {
      axis.put(q, 0, c.a[i], c.r0[i]);
      axis.put(q, 2, c.b[i], c.r1[i]);
      const o = i * 4;
      rects[o] = q[0];
      rects[o + 1] = q[1];
      rects[o + 2] = q[2];
      rects[o + 3] = q[3];
    }
    const quads = new Int32Array(c.n).fill(1);
    let pos = null;
    Object.defineProperty(shape, "pos", { get: () => (pos ??= expanded(quads)), enumerable: true });
    Object.assign(shape, { rects, quads, outline: null });
  }
  if (entry) Object.assign(entry, { shapeKey: key, shape });
  return shape;
}

// One packed RGBA word per vertex of the triangle list, or per cell for instanced cells, filled a cell at a time (byte
// order follows the platform, as the view does).
function fillOf(shape, colorOf, alpha) {
  const { quads } = shape;
  const instanced = !!shape.rects;
  const rgba = new Uint8Array(instanced ? quads.length * 4 : (shape.pos.length / 2) * 4);
  const words = new Uint32Array(rgba.buffer);
  const one = new Uint8Array(4);
  const word = new Uint32Array(one.buffer);
  let o = 0;
  for (let i = 0; i < quads.length; i++) {
    const c = colorOf(i);
    one[0] = c[0];
    one[1] = c[1];
    one[2] = c[2];
    one[3] = Math.round((c[3] ?? 255) * alpha);
    if (instanced) words[o++] = word[0];
    else words.fill(word[0], o, (o += quads[i] * 6));
  }
  if (!instanced) return { pos: shape.pos, rgba, cells: quads };
  let expandedRgba = null;
  return {
    rects: shape.rects,
    cellRgba: rgba,
    cells: quads,
    get pos() {
      return shape.pos;
    },
    get rgba() {
      if (!expandedRgba) {
        expandedRgba = new Uint8Array(quads.length * 24);
        const out = new Uint32Array(expandedRgba.buffer);
        for (let i = 0; i < quads.length; i++) out.fill(words[i], i * 6, i * 6 + 6);
      }
      return expandedRgba;
    },
  };
}

function borderDraw(axis, shape, p) {
  if (!p.borderColor || !(p.linewidth > 0)) return [];
  if (!shape.outline) {
    const c = shape.cells;
    let total = 0;
    for (let i = 0; i < c.n; i++) total += 2 * shape.quads[i] + 2;
    const verts = new Float32Array(total * 4);
    let o = 0;
    for (let i = 0; i < c.n; i++) o = writeOutline(verts, o, axis, shape.quads[i], c.a[i], c.b[i], c.r0[i], c.r1[i]);
    shape.outline = verts;
  }
  return [{ verts: shape.outline, lines: true, color: hexRgba(p.borderColor).map((c, i) => (i < 3 ? c / 255 : (c / 255) * (p.alpha ?? 1))), width: p.linewidth * LINEWIDTH_PX }];
}

// Numeric cells of a straight track without a border keep what does not depend on the collapsed clades: the value of every
// cell of every tip, the colours (while the colour scale is the same) and the radial extent of each column. A collapse then
// only computes the scale of the tips that are shown and writes the new rows into the instance boxes; the cells of tips that
// are not shown are moved out of the view. The cells of the shown tips in plain listing form (`cells`, `pos`, `rgba`, used by
// exporters) are built on first use by the general routine below.
function buildCells(app, e, axis, tr) {
  const p = e.layer.params;
  if (axis.kind === "polar" || e.rec.kind !== "num" || (p.borderColor && p.linewidth > 0)) return buildCellsListed(app, e, axis, tr);
  const rec = e.rec;
  const k = rec.variables.length;
  const n = axis.n;
  const w = (tr.r1 - tr.r0) / k;
  const entry = cacheOf(app).get(e.layer.id);
  const key = JSON.stringify([entry?.recKey, axis.kind, tr, n]);
  let st = entry?.cells;
  if (!st || st.key !== key) {
    const values = new Float64Array(k * n);
    for (let j = 0; j < k; j++) for (let v = 0; v < n; v++) {
      const x = rec.cellOf(v, j);
      values[j * n + v] = x == null ? NaN : x;
    }
    st = { key, values, rects: new Float32Array(k * n * 4), sig: null, rgba: null };
    if (entry) entry.cells = st;
  }
  const { values } = st;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of axis.tips) {
    for (let j = 0; j < k; j++) {
      const x = values[j * n + v];
      if (!Number.isFinite(x)) continue;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
  }
  const limits = p.limits ?? [lo, hi];
  const alpha = p.alpha ?? 1;
  const sig = JSON.stringify([limits, p.palette, p.naColor, alpha]);
  if (!st.scale || st.sig !== sig) {
    st.scale = scaleOf("num", [], { palette: p.palette, naColor: p.naColor, limits, levels: rec.levels });
    st.sig = sig;
    const rgba = new Uint8Array(k * n * 4);
    const words = new Uint32Array(rgba.buffer);
    const one = new Uint8Array(4);
    const word = new Uint32Array(one.buffer);
    const colorOf = st.scale.colorShared ?? st.scale.color;
    for (let i = 0; i < values.length; i++) {
      const c = colorOf(values[i]);
      one[0] = c[0];
      one[1] = c[1];
      one[2] = c[2];
      one[3] = Math.round((c[3] ?? 255) * alpha);
      words[i] = word[0];
    }
    st.rgba = rgba;
  }
  const sc = st.scale;
  const { rects } = st;
  const { pos, half } = axis;
  const swap = axis.kind === "dendrogram";
  for (let j = 0; j < k; j++) {
    const r0 = tr.r0 + j * w;
    const r1 = tr.r0 + (j + 1) * w;
    for (let v = 0, o = j * n * 4; v < n; v++, o += 4) {
      const t = pos[v];
      if (t !== t) {
        rects[o] = rects[o + 1] = rects[o + 2] = rects[o + 3] = HIDDEN_Y;
      } else if (swap) {
        rects[o] = t - half;
        rects[o + 1] = r0;
        rects[o + 2] = t + half;
        rects[o + 3] = r1;
      } else {
        rects[o] = r0;
        rects[o + 1] = t - half;
        rects[o + 2] = r1;
        rects[o + 3] = t + half;
      }
    }
  }
  let listed = null;
  const listedOf = () => (listed ??= buildCellsListed(app, e, axis, tr).fill);
  const fill = {
    rects,
    cellRgba: st.rgba,
    get cells() {
      return listedOf().cells;
    },
    get pos() {
      return listedOf().pos;
    },
    get rgba() {
      return listedOf().rgba;
    },
  };
  const texts = p.showColnames !== false && axis.tips.length ? rec.variables.map((label, j) => ({ label, at: axis.project(axis.start, tr.r0 + (j + 0.5) * w) })) : [];
  const legend = p.legend !== false ? legendOfScale(sc, rec.title) : null;
  return { fill, draws: [], over: [], texts, legends: legend ? [legend] : [] };
}

function buildCellsListed(app, e, axis, tr) {
  const p = e.layer.params;
  const rec = e.rec;
  const k = rec.variables.length;
  const w = (tr.r1 - tr.r0) / k;
  const shape = shapeOf(app, e, axis, tr, () => {
    const cells = makeCells(k * axis.tips.length);
    const numeric = rec.kind === "num";
    const values = numeric ? new Float64Array(cells.n) : new Array(cells.n);
    let i = 0;
    for (let j = 0; j < k; j++) {
      for (const v of axis.tips) {
        const x = rec.cellOf(v, j);
        values[i] = numeric && x == null ? NaN : x;
        cells.a[i] = axis.pos[v] - axis.half;
        cells.b[i] = axis.pos[v] + axis.half;
        cells.r0[i] = tr.r0 + j * w;
        cells.r1[i++] = tr.r0 + (j + 1) * w;
      }
    }
    return { values, cells };
  });
  const { values } = shape;
  const sc = scaleOf(rec.kind, values, { palette: p.palette, naColor: p.naColor, limits: p.limits, levels: rec.levels });
  const texts = p.showColnames !== false && axis.tips.length ? rec.variables.map((label, j) => ({ label, at: axis.project(axis.start, tr.r0 + (j + 0.5) * w) })) : [];
  const legend = p.legend !== false ? legendOfScale(sc, rec.title) : null;
  const colorOf = sc.colorShared ?? sc.color;
  return { fill: fillOf(shape, (i) => colorOf(values[i]), p.alpha ?? 1), draws: [], over: borderDraw(axis, shape, p), texts, legends: legend ? [legend] : [] };
}

function valueGuides(axis, tr, p) {
  const { breaks, labels } = axisTicks(tr.limits[0], tr.limits[1]);
  const rr = breaks.map((x) => tr.r0 + ((x - tr.limits[0]) / (tr.limits[1] - tr.limits[0])) * (tr.r1 - tr.r0));
  const draws = p.grid ? [{ verts: Float32Array.from(arcLines(axis, rr)), lines: true, color: [...hexRgba(EXTRA.gridColor).slice(0, 3).map((c) => c / 255), 1], width: EXTRA.gridLinewidth * LINEWIDTH_PX, grid: true }] : [];
  const at = (x) => axis.project(axis.start, tr.r0 + ((x - tr.limits[0]) / (tr.limits[1] - tr.limits[0])) * (tr.r1 - tr.r0));
  const guide = p.axis ? { from: axis.project(axis.start, tr.r0), to: axis.project(axis.start, tr.r1), lo: tr.limits[0], hi: tr.limits[1], at, ticks: rr.map((r, i) => ({ at: axis.project(axis.start, r), label: labels[i] })) } : null;
  return { draws, guide };
}

function buildBars(app, e, axis, tr) {
  const p = e.layer.params;
  const { rec, count } = e.rec;
  const [lo, hi] = tr.limits;
  const shape = shapeOf(app, e, axis, tr, () => {
    const unit = (x) => (Math.min(Math.max(x, lo), hi) - lo) / (hi - lo);
    const span = 2 * axis.half * EXTRA.barFill;
    const cells = makeCells(count);
    const groups = [];
    let clipped = 0;
    let m = 0;
    for (let r = 0; r < count; r++) {
      const a = Math.max(rec.start[r], rec.end[r]);
      const b = Math.min(rec.start[r], rec.end[r]);
      if (a > hi + 1e-12 || b < lo - 1e-12) clipped++;
      const t = axis.pos[rec.node[r]];
      if (Number.isNaN(t)) continue;
      const u0 = unit(rec.start[r]);
      const u1 = unit(rec.end[r]);
      const r0 = tr.r0 + Math.min(u0, u1) * (tr.r1 - tr.r0);
      const r1 = tr.r0 + Math.max(u0, u1) * (tr.r1 - tr.r0);
      if (!(r1 > r0)) continue;
      cells.a[m] = t - span / 2 + rec.slot0[r] * span;
      cells.b[m] = t - span / 2 + rec.slot1[r] * span;
      cells.r0[m] = r0;
      cells.r1[m++] = r1;
      groups.push(rec.group[r]);
    }
    return { cells: trimCells(cells, m), groups, clipped };
  });
  const { groups } = shape;
  const mapped = !!p.colorField;
  const sc = mapped ? scaleOf(e.rec.colorKind, groups, { palette: p.palette, naColor: p.naColor, levels: e.rec.levels }) : null;
  const fixed = hexRgba(p.color ?? EXTRA.barColor);
  const g = valueGuides(axis, tr, p);
  const legend = sc && p.legend !== false ? legendOfScale(sc, p.colorField) : null;
  return { fill: fillOf(shape, (i) => (sc ? sc.color(groups[i]) : fixed), p.alpha ?? 1), draws: g.draws, over: borderDraw(axis, shape, p), guide: g.guide, texts: [], legends: legend ? [legend] : [], clipped: shape.clipped };
}

// Point size: numeric is a fixed size; mapped size = range[0] + sqrt(t) * (range[1] - range[0]) (ggplot2 area scale).
export const sizePx = (size) => size * GG_PT * PT_PX;

function buildPoints(app, e, axis, tr) {
  const p = e.layer.params;
  const { rec, count } = e.rec;
  const [lo, hi] = tr.limits;
  const keep = [];
  let clipped = 0;
  for (let r = 0; r < count; r++) {
    const x = rec.value[r];
    if (x < lo || x > hi) {
      clipped++;
      continue;
    }
    if (Number.isNaN(axis.pos[rec.node[r]])) continue;
    keep.push(r);
  }
  const pos = new Float32Array(keep.length * 2);
  for (let i = 0; i < keep.length; i++) {
    const r = keep[i];
    axis.put(pos, i * 2, axis.pos[rec.node[r]], tr.r0 + ((rec.value[r] - lo) / (hi - lo)) * (tr.r1 - tr.r0));
  }
  const colors = rec.color ? keep.map((r) => rec.color[r]) : null;
  const sc = colors ? scaleOf(e.rec.colorKind, colors, { palette: p.palette, naColor: p.naColor, levels: e.rec.levels }) : null;
  const fixed = hexRgba(p.color ?? EXTRA.pointColor);
  const rgba = new Uint8Array(keep.length * 4);
  const alpha = p.alpha ?? 1;
  for (let i = 0; i < keep.length; i++) {
    const c = sc ? sc.color(colors[i]) : fixed;
    rgba[i * 4] = c[0];
    rgba[i * 4 + 1] = c[1];
    rgba[i * 4 + 2] = c[2];
    rgba[i * 4 + 3] = Math.round((c[3] ?? 255) * alpha);
  }
  const legends = [];
  if (sc && p.legend !== false) {
    const lg = legendOfScale(sc, p.colorField);
    if (lg) legends.push({ ...lg, shape: p.shape ?? 16 });
  }
  let scale = null;
  if (rec.size) {
    const [s0, s1] = p.sizeRange ?? [1, 5];
    let a = Infinity;
    let b = -Infinity;
    for (const r of keep) {
      const s = rec.size[r];
      if (!Number.isFinite(s)) continue;
      a = Math.min(a, s);
      b = Math.max(b, s);
    }
    const sizeOf = (s) => {
      if (!Number.isFinite(s)) return 0;
      const t = b > a ? (s - a) / (b - a) : 0.5;
      return s0 + Math.sqrt(t) * (s1 - s0);
    };
    scale = Float32Array.from(keep, (r) => sizePx(sizeOf(rec.size[r])));
    if (p.legend !== false && Number.isFinite(a)) {
      const { breaks, labels } = axisTicks(a, b);
      legends.push({ title: p.sizeField, field: p.sizeField, kind: "size", items: breaks.map((x, i) => ({ label: labels[i], px: sizePx(sizeOf(x)) })) });
    }
  }
  const group = { pos, rgba, count: keep.length, shape: p.shape ?? 16, style: p, px: rec.size ? 1 : sizePx(p.size ?? 1.5), fixedPx: true, scale, owner: e.layer.id };
  const g = valueGuides(axis, tr, p);
  return { group, draws: g.draws, guide: g.guide, texts: [], legends, clipped };
}

// ---- Lines and boxplots ----

const unitRgba = (c, alpha = 1) => [c[0] / 255, c[1] / 255, c[2] / 255, ((c[3] ?? 255) / 255) * alpha];
const rrOf = (tr, v) => tr.r0 + ((Math.min(Math.max(v, tr.limits[0]), tr.limits[1]) - tr.limits[0]) / (tr.limits[1] - tr.limits[0])) * (tr.r1 - tr.r0);

// Polyline through (t, rr) vertices as segments; polar steps are split by 1 degree with t and rr interpolated, as R does
// (the tolerance absorbs the float32 tip angles, so a 20 degree step is 20 pieces as in R).
function polyline(axis, ts, rs, out) {
  for (let i = 0; i + 1 < ts.length; i++) {
    const k = axis.kind === "polar" ? Math.max(1, Math.ceil(Math.abs(ts[i + 1] - ts[i]) / EXTRA.arcStep - 1e-4)) : 1;
    let prev = axis.project(ts[i], rs[i]);
    for (let j = 1; j <= k; j++) {
      const f = j / k;
      const q = axis.project(ts[i] + (ts[i + 1] - ts[i]) * f, rs[i] + (rs[i + 1] - rs[i]) * f);
      out.push(prev[0], prev[1], q[0], q[1]);
      prev = q;
    }
  }
}

// Line runs of each group in tip order: breaks at missing values (or skips them), closes only in circular / radial.
function buildLines(app, e, axis, tr) {
  const p = e.layer.params;
  const { rec, count, groups, colorOf, colorLevels } = e.rec;
  const [lo, hi] = tr.limits;
  const order = axis.tips.slice().sort((a, b) => axis.pos[a] - axis.pos[b]);
  const canClose = !!p.closed && (app.layout === "circular" || app.layout === "radial");
  const connect = p.naAction === "connect";
  let clipped = 0;
  const byGroup = new Map(groups.map((g) => [g, new Map()]));
  for (let r = 0; r < count; r++) {
    const x = rec.value[r];
    if (Number.isFinite(x) && (x < lo || x > hi)) clipped++;
    byGroup.get(rec.group[r])?.set(rec.node[r], x);
  }
  const sc = colorLevels ? scaleOf("cat", [...colorOf.values()], { palette: p.palette, naColor: EXTRA.mappedNa, levels: colorLevels }) : null;
  const fixed = hexRgba(p.color ?? EXTRA.lineColor);
  const runs = [];
  for (const g of groups) {
    const vals = byGroup.get(g);
    const ok = order.map((v) => {
      const x = vals.get(v);
      return x != null && Number.isFinite(x) && x >= lo && x <= hi;
    });
    let parts = [];
    if (connect) parts = [order.map((_, i) => i).filter((i) => ok[i])];
    else {
      let cur = [];
      ok.forEach((good, i) => {
        if (good) cur.push(i);
        else if (cur.length) {
          parts.push(cur);
          cur = [];
        }
      });
      if (cur.length) parts.push(cur);
      if (canClose && parts.length > 1 && ok[0] && ok[ok.length - 1]) parts = [[...parts.at(-1), ...parts[0]], ...parts.slice(1, -1)];
    }
    const wrap = canClose && (connect || ok.every(Boolean));
    for (const part of parts) {
      if (part.length < 2 && !(wrap && part.length === order.length)) continue;
      const ts = [];
      const rs = [];
      let turn = 0;
      part.forEach((i, j) => {
        if (j > 0 && i < part[j - 1]) turn = TAU;
        ts.push(axis.pos[order[i]] + turn);
        rs.push(rrOf(tr, vals.get(order[i])));
      });
      if (wrap && part.length === ok.filter(Boolean).length && part.length > 1) {
        ts.push(ts[0] + TAU);
        rs.push(rs[0]);
      }
      runs.push({ group: g, ts, rs });
    }
  }
  const dash = LINETYPES[linetypeName(p.linetype ?? "solid")];
  const width = (p.linewidth ?? 0.6) * LINEWIDTH_PX;
  const colorOfRun = (g) => unitRgba(sc ? sc.color(colorOf.get(g) ?? null) : fixed, p.alpha ?? 1);
  const g = valueGuides(axis, tr, p);
  const draws = [...g.draws];
  const paths = [];
  if (dash && dash.length === 0) {
    const byColor = new Map();
    for (const run of runs) {
      const c = colorOfRun(run.group);
      const key = c.join();
      if (!byColor.has(key)) byColor.set(key, { c, verts: [] });
      polyline(axis, run.ts, run.rs, byColor.get(key).verts);
    }
    for (const { c, verts } of byColor.values()) draws.push({ verts: Float32Array.from(verts), lines: true, color: c, width });
  } else if (dash) {
    for (const run of runs) {
      const segs = [];
      polyline(axis, run.ts, run.rs, segs);
      const pts = [];
      for (let i = 0; i < segs.length; i += 4) {
        if (i === 0) pts.push(segs[0], segs[1]);
        pts.push(segs[i + 2], segs[i + 3]);
      }
      paths.push({ pts, color: colorOfRun(run.group), width, dash });
    }
  }
  const legend = sc && p.legend !== false ? legendOfScale(sc, p.colorField) : null;
  return { draws, paths, guide: g.guide, texts: [], legends: legend ? [legend] : [], clipped, openNote: !!p.closed && !canClose };
}

function buildBoxes(app, e, axis, tr) {
  const p = e.layer.params;
  const { box, outliers, fill, fillKind, levels } = e.rec;
  const hw = axis.half * (p.boxWidth ?? 0.65);
  const sw = hw * EXTRA.staple;
  const shown = box.filter((b) => !Number.isNaN(axis.pos[b.node]));
  const [lo, hi] = tr.limits;
  let clipped = 0;
  for (const b of box) if (b.q[4] > hi + 1e-12 || b.q[0] < lo - 1e-12) clipped++;
  const sc = fill ? scaleOf(fillKind, shown.map((b) => fill.get(b.node)), { palette: p.palette, naColor: EXTRA.mappedNa, levels }) : null;
  const fillFixed = hexRgba(p.fill ?? EXTRA.boxFill);
  const lineFixed = hexRgba(p.color ?? EXTRA.boxColor);
  const fillOfBox = (b) => (sc ? sc.color(fill.get(b.node)) : fillFixed);
  const lineOfBox = (b) => (sc && p.colorField ? sc.color(fill.get(b.node)) : lineFixed);
  const alpha = p.alpha ?? 1;
  const shape = shapeOf(app, e, axis, tr, () => {
    const cells = makeCells(shown.length);
    shown.forEach((b, i) => {
      const t = axis.pos[b.node];
      cells.a[i] = t - hw;
      cells.b[i] = t + hw;
      cells.r0[i] = rrOf(tr, b.q[1]);
      cells.r1[i] = rrOf(tr, b.q[3]);
    });
    return { cells };
  });
  const width = (p.linewidth ?? 0.4) * LINEWIDTH_PX;
  const groups = new Map();
  const linesOf = (c) => {
    const key = c.join();
    if (!groups.has(key)) groups.set(key, { c, under: [], outline: [], median: [] });
    return groups.get(key);
  };
  const arc = (t0, t1, rr, out) => polyline(axis, [t0, t1], [rr, rr], out);
  shown.forEach((b, i) => {
    const t = axis.pos[b.node];
    const g = linesOf(lineOfBox(b));
    const [ymin, lower, middle, upper, ymax] = b.q.map((v) => rrOf(tr, v));
    // Whiskers and their caps (below the box, as ggplot2 draws them first).
    for (const [r0, r1] of [[upper, ymax], [lower, ymin]]) {
      const a = axis.project(t, r0);
      const z = axis.project(t, r1);
      g.under.push(a[0], a[1], z[0], z[1]);
    }
    arc(t - sw, t + sw, ymin, g.under);
    arc(t - sw, t + sw, ymax, g.under);
    const k = shape.quads[i];
    const tmp = new Float32Array((2 * k + 2) * 4);
    writeOutline(tmp, 0, axis, k, shape.cells.a[i], shape.cells.b[i], shape.cells.r0[i], shape.cells.r1[i]);
    g.outline.push(...tmp);
    arc(t - hw, t + hw, middle, g.median);
  });
  const g = valueGuides(axis, tr, p);
  const draws = [...g.draws];
  const over = [];
  for (const { c, under, outline, median } of groups.values()) {
    const color = unitRgba(c);
    if (under.length) draws.push({ verts: Float32Array.from(under), lines: true, color, width });
    if (outline.length) over.push({ verts: Float32Array.from(outline), lines: true, color, width });
    if (median.length) over.push({ verts: Float32Array.from(median), lines: true, color, width: width * EXTRA.medianFatten });
  }
  let group = null;
  if (p.outliers !== false) {
    const keep = outliers.filter((o) => !Number.isNaN(axis.pos[o.node]) && o.value >= lo && o.value <= hi);
    clipped += outliers.filter((o) => o.value < lo || o.value > hi).length;
    const pos = new Float32Array(keep.length * 2);
    const rgba = new Uint8Array(keep.length * 4);
    const byNode = new Map(box.map((b) => [b.node, b]));
    keep.forEach((o, i) => {
      axis.put(pos, i * 2, axis.pos[o.node], rrOf(tr, o.value));
      const c = lineOfBox(byNode.get(o.node));
      rgba.set([c[0], c[1], c[2], c[3] ?? 255], i * 4);
    });
    group = { pos, rgba, count: keep.length, shape: 16, style: p, px: sizePx(EXTRA.outlierSize), fixedPx: true, scale: null, owner: e.layer.id };
  }
  const legend = p.legend === false ? null : sc
    ? glyphLegend(sc, p.fillField, "boxplot", p.color ?? EXTRA.boxColor)
    : { kind: "discrete", glyph: "boxplot", stroke: p.color ?? EXTRA.boxColor,
        field: p.value ?? "boxplot", title: p.value ?? "boxplot",
        items: [{ label: p.value ?? "boxplot", rgba: fillFixed }] };
  return { fill: fillOf(shape, (i) => fillOfBox(shown[i]), alpha), draws, over, group, guide: g.guide, texts: [], legends: legend ? [legend] : [], clipped };
}

// Violin: the outline is a polygon going up the left side and back down the right (ends are straight lines in the projection plane); the fill is a triangle strip along the tip direction.
function buildViolins(app, e, axis, tr) {
  const p = e.layer.params;
  const { curves, fill, fillKind, levels } = e.rec;
  const hw = axis.half * (p.boxWidth ?? 0.65);
  const shown = curves.filter((c) => !Number.isNaN(axis.pos[c.node]));
  const [lo, hi] = tr.limits;
  let clipped = 0;
  for (const c of curves) if (c.y[c.y.length - 1] > hi + 1e-12 || c.y[0] < lo - 1e-12) clipped++;
  const s = p.saturation ?? 1;
  const sc = fill ? scaleOf(fillKind, shown.map((c) => fill.get(c.node)), { palette: p.palette, naColor: EXTRA.mappedNa, levels }) : null;
  const fillFixed = saturate(hexRgba(p.fill ?? EXTRA.boxFill), s);
  const lineFixed = saturate(hexRgba(p.color ?? EXTRA.boxColor), s);
  const fillOf1 = (c) => saturate(sc ? sc.color(fill.get(c.node)) : fillFixed, sc ? s : 1);
  const lineOf1 = (c) => (sc && p.colorField ? saturate(sc.color(fill.get(c.node)), s) : lineFixed);
  const alpha = p.alpha ?? 0.3;
  const width = (p.linewidth ?? 0.25) * LINEWIDTH_PX;
  const m = (c) => c.y.length;
  let tris = 0;
  for (const c of shown) tris += (m(c) - 1) * 6;
  const pos = new Float32Array(tris * 2);
  const rgba = new Uint8Array(tris * 4);
  const words = new Uint32Array(rgba.buffer);
  const one = new Uint8Array(4);
  const word = new Uint32Array(one.buffer);
  const polys = [];
  const groups = new Map();
  const linesOf = (c) => {
    const key = c.join();
    if (!groups.has(key)) groups.set(key, { c, outline: [], quantile: [] });
    return groups.get(key);
  };
  const probs = p.drawQuantiles?.length ? p.drawQuantiles : null;
  const pt = new Float64Array(2);
  let o = 0;
  let v = 0;
  for (const c of shown) {
    const t = axis.pos[c.node];
    const k = m(c);
    const L = new Float32Array(k * 2);
    const R = new Float32Array(k * 2);
    for (let i = 0; i < k; i++) {
      const rr = rrOf(tr, c.y[i]);
      const off = hw * c.width[i];
      axis.put(pt, 0, t - off, rr);
      L[i * 2] = pt[0];
      L[i * 2 + 1] = pt[1];
      axis.put(pt, 0, t + off, rr);
      R[i * 2] = pt[0];
      R[i * 2 + 1] = pt[1];
    }
    const col = fillOf1(c);
    one[0] = col[0];
    one[1] = col[1];
    one[2] = col[2];
    one[3] = Math.round((col[3] ?? 255) * alpha);
    for (let i = 0; i + 1 < k; i++) {
      const tri = [L, i, R, i, L, i + 1, R, i, R, i + 1, L, i + 1];
      for (let j = 0; j < 12; j += 2) {
        const a = tri[j];
        const idx = tri[j + 1] * 2;
        pos[o++] = a[idx];
        pos[o++] = a[idx + 1];
      }
      words.fill(word[0], v, (v += 6));
    }
    const ring = new Float32Array(k * 4);
    ring.set(L, 0);
    for (let i = 0; i < k; i++) {
      ring[(k + i) * 2] = R[(k - 1 - i) * 2];
      ring[(k + i) * 2 + 1] = R[(k - 1 - i) * 2 + 1];
    }
    polys.push({ ring, rgba: [col[0], col[1], col[2], Math.round((col[3] ?? 255) * alpha)] });
    const g = linesOf(lineOf1(c));
    for (let i = 0; i < 2 * k; i++) {
      const j = (i + 1) % (2 * k);
      g.outline.push(ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]);
    }
    if (probs) {
      const qs = violinQuantiles(c.y, c.density, probs);
      for (const q of qs) {
        if (!(q >= lo && q <= hi)) continue;
        const off = hw * violinWidthAt(c, q);
        polyline(axis, [t - off, t + off], [rrOf(tr, q), rrOf(tr, q)], g.quantile);
      }
    }
  }
  const g = valueGuides(axis, tr, p);
  const draws = [...g.draws];
  const over = [];
  for (const { c, outline } of groups.values()) if (outline.length) over.push({ verts: Float32Array.from(outline), lines: true, color: unitRgba(c), width });
  for (const { c, quantile } of groups.values()) if (quantile.length) over.push({ verts: Float32Array.from(quantile), lines: true, color: unitRgba(c), width });
  const lineStroke = p.color ?? EXTRA.boxColor;
  const legend = p.legend === false ? null : sc
    ? glyphLegend(sc, p.fillField, "violin", lineStroke)
    : { kind: "discrete", glyph: "violin", stroke: lineStroke, field: p.value ?? "violin", title: p.value ?? "violin",
        items: [{ label: p.value ?? "violin", rgba: [fillFixed[0], fillFixed[1], fillFixed[2], Math.round((fillFixed[3] ?? 255) * alpha)] }] };
  if (legend && sc) {
    if (legend.ramp) legend.ramp = legend.ramp.map((c) => saturate(c, s));
    for (const it of legend.items ?? []) it.rgba = [...saturate(it.rgba, s).slice(0, 3), Math.round((it.rgba[3] ?? 255) * alpha)];
  }
  return { fill: { pos, rgba, cells: [], polys }, draws, over, group: null, guide: g.guide, texts: [], legends: legend ? [legend] : [], clipped };
}

// Ridgelines: per tip and side, a strip of quads between the baseline (offset 0) and the contour (offset w * H) along
// the tip direction, in the order of the visible tips; vertex colours carry the gradient. Vector exports get polygons in
// the same order (built when first asked for): one per tip and side, or, with a gradient, one per run of segments of
// equal shade step (16 steps, by 8 density bands for "density"), as R draws them. Curves are thinned evenly when the
// layer would exceed RIDGE_VERTEX_BUDGET fill vertices (at least 4 points each); quantiles use the full curves.
const RIDGE_LEVELS = 16;
const RIDGE_BANDS = 8;
const RIDGE_MIN_POINTS = 4;

function buildRidges(app, e, axis, tr) {
  const p = e.layer.params;
  const { curves, fill, fillKind, levels } = e.rec;
  const H = (p.height ?? 0.85) * 2 * axis.half;
  const sides = RIDGE_SIDES[p.side] ?? RIDGE_SIDES.positive;
  const parts = sides.filter((x) => x !== 0);
  const gradient = RIDGE_GRADIENTS.includes(p.gradient) ? p.gradient : "none";
  const shown = curves.filter((c) => !Number.isNaN(axis.pos[c.node])).sort((a, b) => axis.pos[a.node] - axis.pos[b.node]);
  const [lo, hi] = tr.limits;
  let clipped = 0;
  for (const c of curves) if (c.y[c.y.length - 1] > hi + 1e-12 || c.y[0] < lo - 1e-12) clipped++;
  const s = p.saturation ?? 1;
  const sc = fill ? scaleOf(fillKind, shown.map((c) => fill.get(c.node)), { palette: p.palette, naColor: EXTRA.mappedNa, levels }) : null;
  const fillFixed = saturate(hexRgba(p.fill ?? EXTRA.boxFill), s);
  const lineFixed = saturate(hexRgba(p.color ?? EXTRA.boxColor), s);
  const baseOf = (c) => (sc ? saturate(sc.color(fill.get(c.node)), s) : fillFixed);
  const lineOf = (c) => (sc && p.colorField ? saturate(sc.color(fill.get(c.node)), s) : lineFixed);
  const alpha = p.alpha ?? 0.7;
  const unit = (y) => (Math.min(Math.max(y, lo), hi) - lo) / (hi - lo);
  const shadeA = (c, t) => {
    const x = ridgeShade(c, t);
    return [x[0], x[1], x[2], Math.round((c[3] ?? 255) * alpha)];
  };
  let points = 0;
  for (const c of shown) points += c.y.length;
  const nb = gradient === "density" ? RIDGE_BANDS : 1;
  const perCurve = points * parts.length * 6 * nb > RIDGE_VERTEX_BUDGET ? Math.max(RIDGE_MIN_POINTS, Math.floor(RIDGE_VERTEX_BUDGET / Math.max(1, shown.length * parts.length * 6 * nb)) + 1) : Infinity;
  const pt = new Float64Array(2);
  // The drawn points of a curve: rr, normalised width and value of each kept point.
  const pointsOf = (c) => {
    const m = c.y.length;
    const k = Math.min(m, perCurve);
    const yy = new Float64Array(k);
    const ww = new Float64Array(k);
    const rr = new Float64Array(k);
    for (let i = 0; i < k; i++) {
      const j = k === m ? i : Math.round((i * (m - 1)) / (k - 1));
      yy[i] = c.y[j];
      ww[i] = c.width[j];
      rr[i] = rrOf(tr, c.y[j]);
    }
    return { k, yy, ww, rr };
  };
  const at = (t, r) => {
    axis.put(pt, 0, t, r);
    return pt;
  };

  let verts = 0;
  for (const c of shown) verts += (Math.min(c.y.length, perCurve) - 1) * 6 * parts.length * nb;
  const pos = new Float32Array(verts * 2);
  const rgba = new Uint8Array(verts * 4);
  const probs = p.drawQuantiles?.length ? p.drawQuantiles : null;
  const width = (p.linewidth ?? 0.25) * LINEWIDTH_PX;
  const dash = LINETYPES[linetypeName(p.linetype ?? "solid")] ?? [];
  const lineGroups = new Map();
  const linesOf = (c) => {
    const key = c.join();
    if (!lineGroups.has(key)) lineGroups.set(key, { c, n: 0, lines: null, paths: [] });
    return lineGroups.get(key);
  };
  // Line segments are counted first, so each colour gets one typed array.
  const quantilesOf = (c) => (probs ? violinQuantiles(c.y, c.density, probs).filter((q) => q >= lo && q <= hi) : []);
  const qsOf = new Map();
  if (width > 0) {
    for (const c of shown) {
      const k = Math.min(c.y.length, perCurve);
      const g = linesOf(lineOf(c));
      g.n += (k - 1) * 4 * parts.length + (p.baseline !== false && k > 1 ? 4 : 0);
      const qs = quantilesOf(c);
      qsOf.set(c, qs);
      for (const q of qs) {
        const wq = violinWidthAt(c, q);
        const steps = axis.kind === "polar" ? Math.max(1, Math.ceil(Math.abs((sides[1] - sides[0]) * H * wq) / EXTRA.arcStep - 1e-4)) : 1;
        g.n += steps * 4;
      }
    }
    for (const g of lineGroups.values()) {
      g.lines = new Float32Array(g.n);
      g.n = 0;
    }
  }
  const pushLine = (g, x0, y0, x1, y1) => {
    g.lines[g.n++] = x0;
    g.lines[g.n++] = y0;
    g.lines[g.n++] = x1;
    g.lines[g.n++] = y1;
  };
  let o = 0;
  let v = 0;
  const vertex = (x, y, c) => {
    pos[o++] = x;
    pos[o++] = y;
    rgba[v++] = c[0];
    rgba[v++] = c[1];
    rgba[v++] = c[2];
    rgba[v++] = c[3];
  };
  for (const c of shown) {
    const t0 = axis.pos[c.node];
    const { k, yy, ww, rr } = pointsOf(c);
    const base = baseOf(c);
    const flat = shadeA(base, 1);
    const g = width > 0 ? linesOf(lineOf(c)) : null;
    const B = new Float32Array(k * 2);
    for (let i = 0; i < k; i++) B.set(at(t0, rr[i]), i * 2);
    const C = new Float32Array(k * 2);
    for (const sd of parts) {
      for (let i = 0; i < k; i++) C.set(at(t0 + sd * H * ww[i], rr[i]), i * 2);
      const colorB = (i) => (gradient === "value" ? shadeA(base, unit(yy[i])) : gradient === "density" ? shadeA(base, 0) : flat);
      const colorC = (i) => (gradient === "value" ? shadeA(base, unit(yy[i])) : gradient === "density" ? shadeA(base, ww[i]) : flat);
      if (gradient === "density") {
        // Flat-coloured bands between the baseline and the contour, as the vector polygons: thin quads with
        // interpolated colours would alias into stripes.
        const E = new Float32Array(k * (RIDGE_BANDS + 1) * 2);
        for (let i = 0; i < k; i++) {
          for (let f = 0; f <= RIDGE_BANDS; f++) {
            const q = at(t0 + sd * H * ww[i] * (f / RIDGE_BANDS), rr[i]);
            E[(i * (RIDGE_BANDS + 1) + f) * 2] = q[0];
            E[(i * (RIDGE_BANDS + 1) + f) * 2 + 1] = q[1];
          }
        }
        const shades = Array.from({ length: RIDGE_LEVELS }, (_, l) => shadeA(base, l / (RIDGE_LEVELS - 1)));
        const corner = (i, f, col) => vertex(E[(i * (RIDGE_BANDS + 1) + f) * 2], E[(i * (RIDGE_BANDS + 1) + f) * 2 + 1], col);
        for (let band = 1; band <= RIDGE_BANDS; band++) {
          for (let i = 0; i + 1 < k; i++) {
            const lev = Math.round(Math.min(1, Math.max(0, ((band - 0.5) / RIDGE_BANDS) * ((ww[i] + ww[i + 1]) / 2))) * (RIDGE_LEVELS - 1));
            const col = shades[lev];
            corner(i, band - 1, col);
            corner(i, band, col);
            corner(i + 1, band - 1, col);
            corner(i + 1, band - 1, col);
            corner(i, band, col);
            corner(i + 1, band, col);
          }
        }
      } else for (let i = 0; i + 1 < k; i++) {
        const b0 = colorB(i);
        const b1 = colorB(i + 1);
        const c0 = colorC(i);
        vertex(B[i * 2], B[i * 2 + 1], b0);
        vertex(C[i * 2], C[i * 2 + 1], c0);
        vertex(B[i * 2 + 2], B[i * 2 + 3], b1);
        vertex(B[i * 2 + 2], B[i * 2 + 3], b1);
        vertex(C[i * 2], C[i * 2 + 1], c0);
        vertex(C[i * 2 + 2], C[i * 2 + 3], colorC(i + 1));
      }
      if (g) {
        for (let i = 0; i + 1 < k; i++) pushLine(g, C[i * 2], C[i * 2 + 1], C[i * 2 + 2], C[i * 2 + 3]);
        if (dash.length) g.paths.push(Array.from(C));
      }
    }
    if (g && p.baseline !== false && k > 1) {
      pushLine(g, B[0], B[1], B[(k - 1) * 2], B[(k - 1) * 2 + 1]);
      if (dash.length) g.paths.push([B[0], B[1], B[(k - 1) * 2], B[(k - 1) * 2 + 1]]);
    }
    if (g) {
      for (const q of qsOf.get(c)) {
        const wq = violinWidthAt(c, q);
        const seg = [];
        polyline(axis, [t0 + sides[0] * H * wq, t0 + sides[1] * H * wq], [rrOf(tr, q), rrOf(tr, q)], seg);
        for (let i = 0; i < seg.length; i += 4) pushLine(g, seg[i], seg[i + 1], seg[i + 2], seg[i + 3]);
        if (dash.length) {
          const path = [seg[0], seg[1]];
          for (let i = 0; i < seg.length; i += 4) path.push(seg[i + 2], seg[i + 3]);
          g.paths.push(path);
        }
      }
    }
  }

  // Polygons for the vector exports, in drawing order.
  const ridgePolys = () => {
    const polys = [];
    for (const c of shown) {
      const t0 = axis.pos[c.node];
      const { k, yy, ww, rr } = pointsOf(c);
      const base = baseOf(c);
      for (const sd of parts) {
        if (gradient === "none") {
          const ring = new Float32Array(k * 4);
          for (let i = 0; i < k; i++) ring.set(at(t0 + sd * H * ww[i], rr[i]), i * 2);
          for (let i = 0; i < k; i++) ring.set(at(t0, rr[k - 1 - i]), (k + i) * 2);
          polys.push({ ring, rgba: shadeA(base, 1) });
          continue;
        }
        const bands = gradient === "value" ? 1 : RIDGE_BANDS;
        for (let band = 1; band <= bands; band++) {
          const level = (i) => {
            const t = gradient === "value" ? unit((yy[i] + yy[i + 1]) / 2) : ((band - 0.5) / bands) * ((ww[i] + ww[i + 1]) / 2);
            return Math.round(Math.min(1, Math.max(0, t)) * (RIDGE_LEVELS - 1));
          };
          let i = 0;
          while (i + 1 < k) {
            const lev = level(i);
            let j = i + 1;
            while (j + 1 < k && level(j) === lev) j++;
            const ring = [];
            for (let a = i; a <= j; a++) ring.push(...at(t0 + (sd * H * ww[a] * band) / bands, rr[a]));
            for (let a = j; a >= i; a--) ring.push(...at(t0 + (sd * H * ww[a] * (band - 1)) / bands, rr[a]));
            polys.push({ ring: Float32Array.from(ring), rgba: shadeA(base, lev / (RIDGE_LEVELS - 1)) });
            i = j;
          }
        }
      }
    }
    return polys;
  };
  let polys = null;

  const gd = valueGuides(axis, tr, p);
  const over = [];
  const paths = [];
  for (const { c, lines, paths: runs } of lineGroups.values()) {
    if (!dash.length) {
      if (lines?.length) over.push({ verts: lines, lines: true, color: unitRgba(c), width });
    } else for (const pts of runs) paths.push({ pts, color: unitRgba(c), width, dash });
  }
  const texts = axis.kind === "panel" ? shown.map((c) => ({ at: axis.project(axis.pos[c.node], tr.r1), label: labelOf(app.tree, c.node), away: [1, 0] })) : [];
  const lineStroke = p.color ?? EXTRA.boxColor;
  const legend = p.legend === false ? null : sc
    ? glyphLegend(sc, p.fillField, "violin", lineStroke)
    : { kind: "discrete", glyph: "violin", stroke: lineStroke, field: p.value ?? "ridge", title: p.value ?? "ridge",
        items: [{ label: p.value ?? "ridge", rgba: [fillFixed[0], fillFixed[1], fillFixed[2], Math.round((fillFixed[3] ?? 255) * alpha)] }] };
  if (legend && sc) {
    if (legend.ramp) legend.ramp = legend.ramp.map((c) => saturate(c, s));
    for (const it of legend.items ?? []) it.rgba = [...saturate(it.rgba, s).slice(0, 3), Math.round((it.rgba[3] ?? 255) * alpha)];
  }
  const fillOut = {
    pos,
    rgba,
    cells: [],
    ordered: true,
    get polys() {
      return (polys ??= ridgePolys());
    },
  };
  return { fill: fillOut, draws: gd.draws, over, paths, group: null, guide: gd.guide, texts, legends: legend ? [legend] : [], clipped, ridges: shown.length, thinned: Number.isFinite(perCurve) ? perCurve : null };
}

// ---- Overlay text and axes ----

// Convert world anchors and directions to screen: text runs away from the slot and stays upright (same rule as R's extra_edge_frame()).
function screenFrame(app, v, at, away) {
  const X = (x) => v.screenX(x);
  const Y = (y) => v.screenY(y);
  const x0 = X(at[0]);
  const y0 = Y(at[1]);
  let dx = X(at[0] + away[0]) - x0;
  let dy = Y(at[1] + away[1]) - y0;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  const flip = dx < -1e-9 || (Math.abs(dx) <= 1e-9 && dy > 0);
  return { x: x0, y: y0, dx, dy, angle: Math.atan2(dy, dx) + (flip ? Math.PI : 0), align: flip ? "right" : "left" };
}

export function drawExtra2d(app, ctx, v, layer) {
  const b = app.built.get(layer.id);
  if (!b || b.error) return;
  const axis = b.axisInfo;
  if (!axis) return;
  const size = EXTRA.textPt * PT_PX;
  const fg = app.theme?.fgcolor ?? "#000000";
  const text = (f, s, offset) => {
    ctx.save();
    ctx.translate(f.x + f.dx * offset, f.y + f.dy * offset);
    ctx.rotate(f.angle);
    ctx.textAlign = f.align;
    ctx.fillText(s, 0, 0);
    ctx.restore();
  };
  for (const path of b.paths ?? []) {
    const X = (x) => v.screenX(x);
    ctx.save();
    ctx.strokeStyle = `rgba(${Math.round(path.color[0] * 255)}, ${Math.round(path.color[1] * 255)}, ${Math.round(path.color[2] * 255)}, ${path.color[3]})`;
    ctx.lineWidth = path.width;
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    ctx.setLineDash(path.dash.map((d) => d * path.width));
    ctx.beginPath();
    for (let i = 0; i < path.pts.length; i += 2) {
      const x = X(path.pts[i]);
      const y = v.screenY(path.pts[i + 1]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.font = fontCss({ family: app.font.family }, size);
  ctx.textBaseline = "middle";
  ctx.fillStyle = fg;
  for (const t of b.texts ?? []) text(screenFrame(app, v, t.at, t.away ?? axis.away), t.label, EXTRA.tickPx);
  const g = b.guide;
  if (!g) return;
  const a = screenFrame(app, v, g.from, axis.away);
  const z = screenFrame(app, v, g.to, axis.away);
  ctx.strokeStyle = fg;
  ctx.lineWidth = EXTRA.axisLinewidth * LINEWIDTH_PX;
  ctx.lineCap = "butt";
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(z.x, z.y);
  // Labels are thinned on screen: each needs the text size along the axis plus 0.3 mm.
  const fitted = g.at ? fitTicks(g.lo, g.hi, Math.hypot(z.x - a.x, z.y - a.y), EXTRA.textPt * PT_PX + 0.3 * (96 / 25.4)) : null;
  const ticks = fitted ? fitted.breaks.map((x, i) => ({ at: g.at(x), label: fitted.labels[i] })) : g.ticks;
  for (const tk of ticks) {
    const f = screenFrame(app, v, tk.at, axis.away);
    ctx.moveTo(f.x, f.y);
    ctx.lineTo(f.x + f.dx * EXTRA.tickPx, f.y + f.dy * EXTRA.tickPx);
  }
  ctx.stroke();
  for (const tk of ticks) text(screenFrame(app, v, tk.at, axis.away), tk.label, EXTRA.tickPx * 2);
}
