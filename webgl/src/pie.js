// Node pies (add_node_pie): data joining, format detection, validation and normalisation, colours, size, geometry, hit testing and vector export.
// Rules match R/add_node_pie.R: match by node number, unique node label or MRCA of two or more tips; wide tables have one column per category,
// long tables a category column plus a value column; values are normalised per node; the diameter unit is mm (fixed physical size) or data units on the branch-length axis;
// angle 0 points right and counter-clockwise is positive, sectors run clockwise in category order from startAngle.
import { labelOf, idOf } from "./model.js";
import { keyString } from "./table.js";
import { discreteColors, hexRgba, levelsOf } from "./colormap.js";
import { datasetOf, sizePx } from "./extra.js";
import { LINEWIDTH_PX } from "./annotations.js";

const TAU = 2 * Math.PI;
const EXAMPLES = 5;
export const PIE = { size: 4, sizeRange: [2, 8], startAngle: 90, borderColor: "#FFFFFF", linewidth: 0.2 };
// Arc points per full turn from the physical radius, as R: 32 to 360, arc steps of at most 0.5 mm.
const MM_PX = 96 / 25.4;
const arcPoints = (rPx) => Math.min(360, Math.max(32, Math.ceil((2 * Math.PI * rPx) / MM_PX / 0.5)));

// R encodes alpha with round-half-to-even (farver), so 0.7 * 255 = 178.5 becomes 178.
const rint = (x) => {
  const f = Math.floor(x);
  const d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1;
};
const fail = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });
const examples = (xs) => [...new Set(xs)].slice(0, EXAMPLES);

function column(table, name, arg) {
  if (!name) throw fail("needColumn", { arg });
  const c = table.columns.find((x) => x.name === name);
  if (!c) throw fail("missingColumn", { arg, column: name });
  return c;
}
const isNum = (c) => c.type === "num";
const numAt = (c, i) => {
  const x = c.values[i];
  return x == null || x === "NA" ? NaN : Number(x);
};
const strAt = (c, i) => keyString(c.type, c.values[i] == null || (isNum(c) && c.values[i] === "NA") ? null : isNum(c) ? Number(c.values[i]) : c.values[i]);

// ---- Node matching ----

const keyCache = new WeakMap();
function nodeKeys(tree, mode) {
  let per = keyCache.get(tree);
  if (!per) keyCache.set(tree, (per = {}));
  if (per[mode]) return per[mode];
  const keys = new Map();
  const dup = new Set();
  const end = mode === "tip" ? tree.n : tree.N;
  for (let v = 0; v < end; v++) {
    const k = mode === "node" ? String(idOf(tree, v)) : labelOf(tree, v);
    if (k == null || k === "") continue;
    if (keys.has(k)) dup.add(k);
    else keys.set(k, v);
  }
  return (per[mode] = { keys, dup });
}

// Tip list of each row: a single column is split on commas, semicolons or vertical bars, with several columns each column is one tip.
function tipLists(table, cols) {
  const out = new Array(table.nrow);
  for (let i = 0; i < table.nrow; i++) {
    let parts;
    if (cols.length === 1) parts = String(strAt(cols[0], i) ?? "").split(/[,;|]/);
    else parts = cols.map((c) => strAt(c, i) ?? "");
    out[i] = parts.map((s) => s.trim()).filter(Boolean);
  }
  return out;
}

// As R's pie_match_nodes(): returns the node of each row (-1 if unmatched) and the key text for reports.
function matchRows(tree, table, p) {
  const node = new Int32Array(table.nrow).fill(-1);
  const keys = new Array(table.nrow);
  if (p.treeBy === "mrca") {
    const cols = (p.tips ?? []).map((name) => column(table, name, "tips"));
    if (!cols.length) throw fail("needColumn", { arg: "tips" });
    const lists = tipLists(table, cols);
    const short = [];
    lists.forEach((t, i) => t.length < 2 && short.push(i + 1));
    if (short.length) throw fail("tipsShort", { examples: short.slice(0, EXAMPLES) });
    const { keys: tipKeys, dup } = nodeKeys(tree, "tip");
    const pos = new Int32Array(tree.N);
    const path = [];
    for (let i = 0; i < lists.length; i++) {
      const t = lists[i];
      keys[i] = t.join(", ");
      const hit = t.filter((s) => dup.has(s));
      if (hit.length) throw fail("tipDup", { examples: examples(hit), row: i + 1 });
      const ids = t.map((s) => tipKeys.get(s));
      if (ids.some((v) => v === undefined)) continue;
      path.length = 0;
      for (let v = ids[0]; v >= 0; v = tree.parent[v]) path.push(v);
      path.forEach((v, j) => (pos[v] = j + 1));
      let best = 1;
      for (let j = 1; j < ids.length; j++) {
        let v = ids[j];
        while (pos[v] === 0) v = tree.parent[v];
        best = Math.max(best, pos[v]);
      }
      node[i] = path[best - 1];
      for (const v of path) pos[v] = 0;
    }
    return { node, keys };
  }
  const by = column(table, p.dataBy, "by");
  const { keys: map, dup } = nodeKeys(tree, p.treeBy === "node" ? "node" : "label");
  const hits = [];
  for (let i = 0; i < table.nrow; i++) {
    const k = strAt(by, i);
    keys[i] = k ?? "NA";
    if (k == null) continue;
    if (p.treeBy !== "node" && dup.has(k)) hits.push(k);
    const v = map.get(k);
    if (v !== undefined) node[i] = v;
  }
  if (hits.length) throw fail("labelDup", { examples: examples(hits) });
  return { node, keys };
}

// Without an explicit join key, as R's by = NULL: try the node and label columns in turn.
export function guessPieKey(table) {
  const names = table.columns.map((c) => c.name);
  if (names.includes("node")) return { treeBy: "node", dataBy: "node" };
  if (names.includes("label")) return { treeBy: "label", dataBy: "label" };
  return { treeBy: "label", dataBy: names[0] ?? null };
}

// ---- Data format ----

// As R's pie_format(): explicit columns first; auto infers only when unambiguous (numeric columns only is wide, exactly one categorical and one numeric column is long).
export function pieFormat(table, p) {
  const wideArgs = !!p.columns?.length;
  const longArgs = !!(p.category || p.value);
  const format = p.format ?? "auto";
  if (wideArgs && longArgs) throw fail("mixedFormat");
  if (format === "wide" && longArgs) throw fail("formatWideArgs");
  if (format === "long" && wideArgs) throw fail("formatLongArgs");
  if (longArgs && !(p.category && p.value)) throw fail("longNeedsBoth");
  if (wideArgs) return { format: "wide", columns: p.columns };
  if (longArgs) return { format: "long", category: p.category, value: p.value };
  const reserved = new Set([p.treeBy === "mrca" ? null : p.dataBy, ...(p.treeBy === "mrca" ? p.tips ?? [] : []), p.sizeBy].filter(Boolean));
  const rest = table.columns.filter((c) => !reserved.has(c.name));
  const num = rest.filter(isNum).map((c) => c.name);
  const other = rest.filter((c) => !isNum(c)).map((c) => c.name);
  if (format === "wide" && num.length) {
    if (other.length) throw fail("wideNonNumeric", { examples: other.slice(0, EXAMPLES) });
    return { format: "wide", columns: num };
  }
  const longOk = other.length === 1 && num.length === 1;
  if (format === "long" && longOk) return { format: "long", category: other[0], value: num[0] };
  if (format === "auto" && !other.length && num.length) return { format: "wide", columns: num };
  if (format === "auto" && longOk) return { format: "long", category: other[0], value: num[0] };
  throw fail("formatAmbiguous", { examples: rest.map((c) => c.name).slice(0, 8) });
}

function checkValues(c, rows, name) {
  if (!isNum(c)) throw fail("notNumeric", { column: name });
  let missing = 0;
  const neg = [];
  for (const i of rows) {
    const x = numAt(c, i);
    if (Number.isNaN(x)) missing++;
    else if (!Number.isFinite(x)) throw fail("nonFinite", { column: name });
    else if (x < 0) neg.push(x);
  }
  if (missing) throw fail("missingValue", { column: name, count: missing });
  if (neg.length) throw fail("negative", { column: name, examples: examples(neg.map(String)) });
}

// ---- Records ----

// Each node with data: category values (in category order), proportions and diameter; also the report of unmatched rows.
export function pieRecords(app, p) {
  const ds = datasetOf(app, p.data);
  if (!ds) throw fail(p.data == null ? "needData" : "noData");
  const { tree } = app;
  const table = ds.table;
  if (p.treeBy !== "mrca" && !p.dataBy) throw fail("needColumn", { arg: "by" });
  const m = matchRows(tree, table, p);
  const rows = [];
  const unmatched = [];
  for (let i = 0; i < table.nrow; i++) (m.node[i] >= 0 ? rows : unmatched).push(i);
  if (!rows.length) throw fail("noMatch");
  const fmt = pieFormat(table, p);
  const nameOf = (v) => labelOf(tree, v) || `node ${idOf(tree, v)}`;
  const nodes = [];
  const index = new Map();
  const nodeOf = (v) => {
    if (!index.has(v)) {
      index.set(v, nodes.length);
      nodes.push(v);
    }
    return index.get(v);
  };
  let categories;
  let cells;
  let title;
  if (fmt.format === "wide") {
    const cols = fmt.columns.map((name) => column(table, name, "columns"));
    const dup = [];
    for (const i of rows) {
      if (index.has(m.node[i])) dup.push(nameOf(m.node[i]));
      nodeOf(m.node[i]);
    }
    if (dup.length) throw fail("wideDup", { examples: examples(dup) });
    cols.forEach((c, j) => checkValues(c, rows, fmt.columns[j]));
    categories = fmt.columns.slice();
    const k = categories.length;
    cells = new Float64Array(nodes.length * k);
    for (const i of rows) {
      const r = index.get(m.node[i]);
      cols.forEach((c, j) => (cells[r * k + j] = numAt(c, i)));
    }
    title = "category";
  } else {
    const catCol = column(table, fmt.category, "category");
    const valCol = column(table, fmt.value, "value");
    const seen = new Set();
    for (const i of rows) {
      const s = strAt(catCol, i);
      if (s == null) throw fail("categoryNA", { column: fmt.category });
      seen.add(s);
    }
    checkValues(valCol, rows, fmt.value);
    categories = levelsOf({ levels: catCol.levels ?? null }, { seen });
    const order = new Map(categories.map((c, j) => [c, j]));
    const k = categories.length;
    for (const i of rows) nodeOf(m.node[i]);
    cells = new Float64Array(nodes.length * k);
    const filled = new Uint8Array(nodes.length * k);
    const dup = [];
    for (const i of rows) {
      const j = order.get(strAt(catCol, i));
      const at = index.get(m.node[i]) * k + j;
      if (filled[at]) dup.push(`${nameOf(m.node[i])} / ${categories[j]}`);
      filled[at] = 1;
      cells[at] = numAt(valCol, i);
    }
    if (dup.length) throw fail("cellDup", { examples: examples(dup) });
    title = fmt.category;
  }
  const k = categories.length;
  const fractions = new Float64Array(cells.length);
  const zero = [];
  for (let r = 0; r < nodes.length; r++) {
    let total = 0;
    for (let j = 0; j < k; j++) total += cells[r * k + j];
    if (!(total > 0)) zero.push(nameOf(nodes[r]));
    for (let j = 0; j < k; j++) fractions[r * k + j] = cells[r * k + j] / total;
  }
  if (zero.length) throw fail("zeroSum", { examples: examples(zero) });
  const diameter = new Float64Array(nodes.length).fill(p.size ?? PIE.size);
  if (p.sizeBy) {
    const c = column(table, p.sizeBy, "size_by");
    if (!isNum(c)) throw fail("notNumeric", { column: p.sizeBy });
    const per = new Float64Array(nodes.length).fill(NaN);
    for (const i of rows) {
      const x = numAt(c, i);
      if (!Number.isFinite(x)) throw fail("sizeMissing", { column: p.sizeBy });
      const r = index.get(m.node[i]);
      if (!Number.isNaN(per[r]) && per[r] !== x) throw fail("sizeVaries", { column: p.sizeBy });
      per[r] = x;
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const x of per) {
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    const [s0, s1] = p.sizeRange ?? PIE.sizeRange;
    for (let r = 0; r < nodes.length; r++) diameter[r] = s0 + Math.sqrt(hi > lo ? (per[r] - lo) / (hi - lo) : 0.5) * (s1 - s0);
  }
  return {
    nodes: Int32Array.from(nodes), categories, values: cells, fractions, diameter, title, format: fmt,
    rows: table.nrow, matched: rows.length, unmatched: { count: unmatched.length, examples: examples(unmatched.map((i) => m.keys[i] ?? "NA")) },
  };
}

// Category colours (RGBA): named palettes (objects) pick by name, otherwise k colours in category order.
export function pieColors(palette, categories) {
  if (palette && typeof palette === "object" && !Array.isArray(palette)) {
    const missing = categories.filter((c) => !(c in palette));
    if (missing.length) throw fail("paletteMissing", { examples: missing.slice(0, EXAMPLES) });
    return categories.map((c) => hexRgba(palette[c]));
  }
  return discreteColors(palette ?? null, categories.length);
}

// ---- Geometry ----

// One instance per sector: centre (world coordinates), start and end angle, radius (in size units) and colour; ordered by node, then category.
const recordCache = new WeakMap();
const RECORD_KEYS = ["data", "treeBy", "dataBy", "tips", "format", "columns", "category", "value", "size", "sizeBy", "sizeRange"];

function recordsOf(app, layer) {
  const p = layer.params;
  let per = recordCache.get(app);
  if (!per) recordCache.set(app, (per = new Map()));
  const ds = datasetOf(app, p.data);
  const key = JSON.stringify(RECORD_KEYS.map((k) => p[k] ?? null));
  const hit = per.get(layer.id);
  if (hit && hit.key === key && hit.tree === app.tree && hit.table === ds?.table) {
    if (hit.error) throw hit.error;
    return hit.rec;
  }
  const entry = { key, tree: app.tree, table: ds?.table };
  per.set(layer.id, entry);
  try {
    entry.rec = pieRecords(app, p);
  } catch (e) {
    entry.error = e;
    throw e;
  }
  return entry.rec;
}

export const pieAxis = (scene) => (scene.swap ? "y" : "x");

export function buildPie(app, layer) {
  const p = layer.params;
  let rec;
  let colors;
  try {
    rec = recordsOf(app, layer);
    colors = pieColors(p.palette, rec.categories);
  } catch (e) {
    return { error: { code: e.code ?? "invalid", ...e }, legends: [] };
  }
  const { scene, lay } = app;
  const k = rec.categories.length;
  const alpha = p.alpha ?? 1;
  const start0 = ((p.startAngle ?? PIE.startAngle) * Math.PI) / 180;
  let slices = 0;
  let hidden = 0;
  const shown = [];
  for (let r = 0; r < rec.nodes.length; r++) {
    if (lay.hidden[rec.nodes[r]]) {
      hidden++;
      continue;
    }
    shown.push(r);
    for (let j = 0; j < k; j++) if (rec.fractions[r * k + j] > 0) slices++;
  }
  // Draw order follows R: by node id, then category.
  shown.sort((a, b) => idOf(app.tree, rec.nodes[a]) - idOf(app.tree, rec.nodes[b]));
  const center = new Float32Array(slices * 2);
  const ang = new Float32Array(slices * 2);
  const radius = new Float32Array(slices);
  const rgba = new Uint8Array(slices * 4);
  const slot = new Int32Array(slices);
  const pieNode = new Int32Array(shown.length);
  const pieFirst = new Int32Array(shown.length + 1);
  let s = 0;
  shown.forEach((r, q) => {
    const v = rec.nodes[r];
    pieNode[q] = v;
    pieFirst[q] = s;
    let cum = 0;
    for (let j = 0; j < k; j++) {
      const f = rec.fractions[r * k + j];
      if (!(f > 0)) continue;
      center[s * 2] = scene.coords.x[v];
      center[s * 2 + 1] = scene.coords.y[v];
      ang[s * 2] = start0 - cum * TAU;
      cum += f;
      ang[s * 2 + 1] = start0 - cum * TAU;
      radius[s] = rec.diameter[r] / 2;
      const c = colors[j];
      rgba.set([c[0], c[1], c[2], rint((c[3] ?? 255) * alpha)], s * 4);
      slot[s] = r * k + j;
      s++;
    }
  });
  pieFirst[shown.length] = s;
  const border = p.borderColor && p.linewidth > 0 ? hexRgba(p.borderColor) : null;
  const pies = { owner: layer.id, count: slices, center, ang, radius, rgba, unit: p.sizeUnit === "data" ? "data" : "mm", axis: pieAxis(scene), border, borderPx: border ? p.linewidth * LINEWIDTH_PX : 0, pieNode, pieFirst, slot };
  const legends = p.legend !== false ? [{ title: rec.title, field: rec.title, kind: "discrete", items: rec.categories.map((label, j) => ({ label, rgba: colors[j] })) }] : [];
  const warnings = [];
  if (rec.unmatched.count) warnings.push({ code: "unmatched", ...rec.unmatched });
  return { pies, rec, colors, legends, warnings, stats: { rows: rec.rows, matched: rec.matched, nodes: rec.nodes.length, hidden, shown: shown.length } };
}

// Diameter unit converted to CSS pixels: mm uses the same conversion as ggplot2 point sizes; data units use the scale of the branch-length axis.
export function pieRadiusPx(pies, view) {
  return pies.unit === "mm" ? sizePx(1) : pies.axis === "y" ? view.sy : view.sx;
}

// ---- Hit testing and export ----

// Topmost pie sector at screen coordinates (px, py).
export function pieHitAt(app, px, py) {
  const v = app.view;
  for (let i = app.layers.length - 1; i >= 0; i--) {
    const layer = app.layers[i];
    if (layer.type !== "node_pie" || !layer.visible) continue;
    const b = app.built.get(layer.id);
    const pies = b?.pies;
    if (!pies?.count) continue;
    const scale = pieRadiusPx(pies, v);
    for (let q = pies.pieNode.length - 1; q >= 0; q--) {
      const s0 = pies.pieFirst[q];
      const x = v.screenX(pies.center[s0 * 2]);
      const y = v.screenY(pies.center[s0 * 2 + 1]);
      const dx = px - x;
      const dy = y - py;
      const r = pies.radius[s0] * scale + pies.borderPx / 2;
      if (dx * dx + dy * dy > r * r) continue;
      const a = Math.atan2(dy, dx);
      let hit = s0;
      for (let s = s0; s < pies.pieFirst[q + 1]; s++) {
        const span = pies.ang[s * 2] - pies.ang[s * 2 + 1];
        const rel = (((pies.ang[s * 2] - a) % TAU) + TAU) % TAU;
        if (rel <= span || span >= TAU - 1e-6) {
          hit = s;
          break;
        }
      }
      const rec = b.rec;
      const k = rec.categories.length;
      const cell = pies.slot[hit];
      return { layer: layer.id, node: pies.pieNode[q], category: rec.categories[cell % k], value: rec.values[cell], fraction: rec.fractions[cell] };
    }
  }
  return null;
}

// Vector primitives (screen CSS pixels, y down): one polygon per sector (grouped by colour), borders as segments; arcs follow R's subdivision rule.
export function pieItems(pies, view, X, Y, visible) {
  const items = [];
  if (!pies?.count) return items;
  const scale = pieRadiusPx(pies, view);
  const byColor = new Map();
  const edges = [];
  for (let s = 0; s < pies.count; s++) {
    const cx = X(pies.center[s * 2]);
    const cy = Y(pies.center[s * 2 + 1]);
    const r = pies.radius[s] * scale;
    if (!(r > 0) || !visible(cx - r, cy - r, cx + r, cy + r, 1)) continue;
    const a0 = pies.ang[s * 2];
    const span = pies.ang[s * 2 + 1] - a0;
    const full = Math.abs(span) >= TAU - 1e-6;
    const n = Math.max(2, Math.ceil((Math.abs(span) / TAU) * arcPoints(r)));
    const poly = [];
    for (let i = 0; i <= n; i++) {
      const t = a0 + (span * i) / n;
      poly.push(cx + r * Math.cos(t), cy - r * Math.sin(t));
    }
    if (!full) poly.push(cx, cy);
    const c = pies.rgba.subarray(s * 4, s * 4 + 4);
    const key = `${c[0]},${c[1]},${c[2]},${c[3]}`;
    if (!byColor.has(key)) byColor.set(key, []);
    byColor.get(key).push(poly);
    if (pies.border) {
      const m = full ? poly.length - 2 : poly.length;
      for (let i = 0; i < m; i += 2) edges.push(poly[i], poly[i + 1], poly[(i + 2) % poly.length], poly[(i + 3) % poly.length]);
    }
  }
  for (const [key, polys] of byColor) {
    const c = key.split(",").map(Number);
    items.push({ t: "fill", polys, color: [c[0], c[1], c[2], c[3] / 255], rule: "nonzero" });
  }
  if (edges.length) items.push({ t: "lines", c: edges, color: [pies.border[0], pies.border[1], pies.border[2], (pies.border[3] ?? 255) / 255], width: pies.borderPx, cap: "round" });
  return items;
}
