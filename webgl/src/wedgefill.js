import { scaleKey, levelsOf, rampAt, rampColors, paletteColors, discreteColors, hexRgba, DEFAULT_CONTINUOUS, DEFAULT_NA } from "./colormap.js";

// Fill of collapsed clades. A wedge is a triangle whose apex is the clade node; cutting it by lines through the apex gives
// pieces whose areas are proportional to the length of their share of the base, so a colour holding n of N tips takes
// n / N of the area in every layout. Pieces run from the base end of the first tip to that of the last one.

export const SUMMARIES = ["mean", "median", "min", "max"];
export const FILL_FROM = ["tips", "node"];

// Distinct codes among `codes[lo, lo + count)`, most frequent first; equal counts keep the order of first appearance.
export function tally(codes, lo, count) {
  const seen = new Map();
  for (let i = lo; i < lo + count; i++) {
    const c = codes[i];
    const e = seen.get(c);
    if (e) e[0]++;
    else seen.set(c, [1, i]);
  }
  return [...seen].sort((a, b) => b[1][0] - a[1][0] || a[1][1] - b[1][1]).map(([code, [n]]) => ({ code, n }));
}

// Cumulative area shares of pieces with the given counts; the last one is exactly 1.
export function shares(counts) {
  const total = counts.reduce((s, n) => s + n, 0);
  let run = 0;
  return counts.map((n, i) => (i === counts.length - 1 ? 1 : (run += n) / total));
}

// Pieces of the tips' branch colours: `rgba` holds the displayed colour of every node (4 bytes each).
export function inheritedPieces(tree, v, rgba) {
  const lo = tree.tipLo[v];
  const count = tree.tipCount[v];
  const codes = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const o = (lo + i) * 4;
    codes[i] = ((rgba[o] << 24) | (rgba[o + 1] << 16) | (rgba[o + 2] << 8) | rgba[o + 3]) >>> 0;
  }
  const groups = tally(codes, 0, count);
  return pieces(groups.map((g) => [g.code >>> 24, (g.code >>> 16) & 255, (g.code >>> 8) & 255, g.code & 255]), groups.map((g) => g.n));
}

export const pieces = (colors, counts) => ({ colors, counts, cum: shares(counts) });

export const solidPieces = (rgba) => pieces([rgba], [1]);

// ---- data mapping ----

// Clades whose mappings draw the same colours share one scale and legend; the summary matters only for continuous tip values.
export const fillSpecKey = (s, continuous = false) => {
  const from = s.from ?? "tips";
  return JSON.stringify([scaleKey(s, continuous), from, continuous && from === "tips" ? s.summary || "mean" : ""]);
};

// Default summary of a continuous field below a clade; categorical fields show their composition.
export const defaultSummary = (kind) => (kind === "continuous" ? "mean" : "composition");

function summarize(values, how) {
  if (!values.length) return NaN;
  if (how === "min") return Math.min(...values);
  if (how === "max") return Math.max(...values);
  if (how === "median") {
    const s = Float64Array.from(values).sort();
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  let sum = 0;
  for (const x of values) sum += x;
  return sum / values.length;
}

// What clade v contributes to the scale of `spec`: category counts (categorical) or one number (continuous).
// Tips without a value are counted as missing so that their share is kept.
export function rawFill(tree, col, spec, v) {
  const node = (spec.from ?? "tips") === "node";
  if (col.kind === "num") {
    if (node) return { value: col.num[v] };
    const xs = [];
    for (let t = tree.tipLo[v]; t < tree.tipLo[v] + tree.tipCount[v]; t++) if (col.num[t] === col.num[t]) xs.push(col.num[t]);
    return { value: summarize(xs, spec.summary || "mean") };
  }
  if (node) return { cats: [[col.str[v] ?? null, 1]] };
  const codes = tally(col.str, tree.tipLo[v], tree.tipCount[v]);
  return { cats: codes.map((g) => [g.code ?? null, g.n]) };
}

// Colours of the clades `raws` (Map node -> rawFill result) of one spec. The scale is trained on the values of these clades only,
// like every other colour scale, which is trained on the data that is drawn.
export function mappedPieces(col, spec, raws) {
  const na = hexRgba(spec.naColor || DEFAULT_NA);
  const out = new Map();
  if (col.kind === "num") {
    let lo = Infinity;
    let hi = -Infinity;
    for (const { value } of raws.values()) {
      if (value === value) {
        if (value < lo) lo = value;
        if (value > hi) hi = value;
      }
    }
    const ramp = rampColors(paletteColors(spec.palette, DEFAULT_CONTINUOUS), 256);
    const span = hi - lo;
    for (const [v, { value }] of raws) out.set(v, solidPieces(value === value ? rampAt(ramp, span > 0 ? (value - lo) / span : 0.5) : na));
    return { pieces: out, stats: { lo, hi } };
  }
  const seen = new Set();
  for (const { cats } of raws.values()) for (const [c] of cats) if (c != null) seen.add(c);
  const stats = { seen };
  const levels = levelsOf(col, stats);
  const cols = discreteColors(spec.palette, levels.length, levels);
  const index = new Map(levels.map((l, i) => [l, i]));
  for (const [v, { cats }] of raws) {
    const colors = cats.map(([c]) => (c != null && index.has(c) ? cols[index.get(c)] : na));
    out.set(v, merged(colors, cats.map(([, n]) => n)));
  }
  return { pieces: out, stats };
}

// Missing and unscaled categories share one colour; their counts are added up so that the pieces stay contiguous per colour.
function merged(colors, counts) {
  const byColor = new Map();
  colors.forEach((c, i) => {
    const k = c.join(",");
    const e = byColor.get(k);
    if (e) e.n += counts[i];
    else byColor.set(k, { c, n: counts[i], first: i });
  });
  const list = [...byColor.values()].sort((a, b) => b.n - a.n || a.first - b.first);
  return pieces(list.map((e) => e.c), list.map((e) => e.n));
}

// ---- GPU data ----

export const SEG_WIDTH = 1024;

// Pieces of all wedges in one float texture: two texels per piece, colour then cumulative share. `slots` maps a node to
// { offset, count } in pieces.
export function packPieces(list) {
  let total = 0;
  for (const [, p] of list) total += p.colors.length;
  const rows = Math.max(1, Math.ceil((total * 2) / SEG_WIDTH));
  const data = new Float32Array(rows * SEG_WIDTH * 4);
  const slots = new Map();
  let at = 0;
  for (const [v, p] of list) {
    slots.set(v, { offset: at, count: p.colors.length });
    for (let i = 0; i < p.colors.length; i++, at++) {
      const c = p.colors[i];
      data.set([c[0] / 255, c[1] / 255, c[2] / 255, (c[3] ?? 255) / 255, p.cum[i], 0, 0, 0], at * 8);
    }
  }
  return { data, rows, slots };
}

// Where along the base a point lies, 0 at the first vertex of the base and 1 at the second; the apex is a.
export function baseParameter(a, b, c, p) {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const wx = c[0] - a[0];
  const wy = c[1] - a[1];
  const det = ux * wy - uy * wx;
  const dx = p[0] - a[0];
  const dy = p[1] - a[1];
  const s = (dx * wy - dy * wx) / det;
  const r = (ux * dy - uy * dx) / det;
  return s + r > 1e-12 ? r / (s + r) : 0.5;
}

// The piece (index) a base parameter falls into.
export function pieceAt(cum, t) {
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] > t) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// Sub-triangles of the wedge (a, b, c), one per piece, as flat [ax, ay, bx, by, cx, cy] rows.
export function pieceTriangles(tri, cum) {
  const out = [];
  let prev = 0;
  for (const end of cum) {
    const p = (t) => [tri[2] + (tri[4] - tri[2]) * t, tri[3] + (tri[5] - tri[3]) * t];
    const [x0, y0] = p(prev);
    const [x1, y1] = p(end);
    out.push([tri[0], tri[1], x0, y0, x1, y1]);
    prev = end;
  }
  return out;
}
