import { PALETTES } from "./palettes.js";

// Same default palettes as taijitree_continuous_palette() / tidyplots_discrete_friendly() on the R side.
export const DEFAULT_CONTINUOUS = ["#2464ab", "#4792c4", "#91c5da", "#fddbc4", "#f2a584", "#d46153", "#b1182d", "#660020"];
export const DEFAULT_DISCRETE = PALETTES.discrete.friendly;
export const DEFAULT_NA = "#7F7F7F";
export const ARTIST_PALETTES = ["metbrewer", "lisa"];
export const PALETTE_KINDS = ["discrete", "continuous", "diverging", ...ARTIST_PALETTES];

// [r, g, b, a] (0-255) of "#RRGGBB", "#RRGGBBAA" or "transparent".
export function hexRgba(hex) {
  if (hex === "transparent") return [255, 255, 255, 0];
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255];
}

// "#RRGGBB", or "#RRGGBBAA" when not opaque.
export function rgbaHex(rgba) {
  const a = rgba[3] ?? 255;
  return `#${(a < 255 ? [...rgba.slice(0, 3), a] : rgba.slice(0, 3)).map((c) => Math.round(c).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

export function paletteColors(palette, fallback) {
  if (Array.isArray(palette)) return palette;
  if (typeof palette === "string") {
    const [set, name] = palette.split("::");
    if (name !== undefined) return PALETTES[set]?.[name] ?? fallback;
    for (const kind of PALETTE_KINDS) if (PALETTES[kind][palette]) return PALETTES[kind][palette];
  }
  return fallback;
}

export function paletteNames(kind) {
  return kind ? Object.keys(PALETTES[kind]) : PALETTE_KINDS.flatMap((k) => Object.keys(PALETTES[k]));
}

// grDevices::colorRampPalette(colors)(n): linear interpolation in RGB space.
export function rampColors(colors, n) {
  const rgb = colors.map(hexRgba);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : (i / (n - 1)) * (rgb.length - 1);
    const lo = Math.min(Math.floor(t), rgb.length - 2);
    const f = rgb.length === 1 ? 0 : t - lo;
    const a = rgb[lo];
    const b = rgb[Math.min(lo + 1, rgb.length - 1)];
    out.push([0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f)).concat(255));
  }
  return out;
}

// tidyplots_downsample_evenly()
export function downsampleEvenly(x, n) {
  if (x.length <= n) return x;
  if (n <= 1) return [x[0]];
  const by = x.length / (n - 1) - 1 / (n - 1);
  const out = [];
  let acc = 1;
  for (let i = 0; i < n; i++) {
    out.push(x[Math.floor(acc) - 1]);
    acc += by;
  }
  return out;
}

// A palette object {level: "#hex"} fixes the colour of the levels it names; the other levels keep the default colour of their position.
export const isLevelPalette = (palette) => palette != null && typeof palette === "object" && !Array.isArray(palette);

// `levels` (the level labels in scale order) is needed only for level palettes.
export function discreteColors(palette, n, levels = null) {
  if (isLevelPalette(palette)) {
    const base = discreteColors(null, n);
    return levels ? levels.map((l, i) => (Object.hasOwn(palette, l) ? hexRgba(palette[l]) : base[i])) : base;
  }
  const colors = paletteColors(palette, DEFAULT_DISCRETE);
  return n <= colors.length ? downsampleEvenly(colors, n).map(hexRgba) : rampColors(colors, n);
}

// The colours a palette stands for, so that an unset palette and its default written out compare equal.
export function paletteKey(palette, continuous) {
  if (isLevelPalette(palette)) return Object.keys(palette).sort().map((k) => `${k}=${palette[k].toUpperCase()}`).join(",");
  return paletteColors(palette, continuous ? DEFAULT_CONTINUOUS : DEFAULT_DISCRETE).map((c) => c.toUpperCase()).join(",");
}

// Identity of a colour scale: mappings of one column that draw the same colours share it (and its legend).
export const scaleKey = (spec, continuous) => JSON.stringify([spec.data ?? null, spec.field, paletteKey(spec.palette, continuous), (spec.naColor || DEFAULT_NA).toUpperCase()]);

const collator = new Intl.Collator("en");

// Variable type: continuous if all values are numeric, otherwise categorical.
export function columnKind(col) {
  return col.kind === "num" ? "continuous" : "discrete";
}

// Finite value range (continuous) or level set (categorical) of the nodes in [lo, hi) not hidden by collapsing;
// R trains colour scales only on data actually drawn, so collapsed nodes do not take part.
export function scopeStats(col, ranges, hidden = null) {
  if (col.kind === "num") {
    let lo = Infinity;
    let hi = -Infinity;
    for (const [a, b] of ranges) {
      for (let v = a; v < b; v++) {
        if (hidden && hidden[v]) continue;
        const x = col.num[v];
        if (x === x) {
          if (x < lo) lo = x;
          if (x > hi) hi = x;
        }
      }
    }
    return { lo, hi };
  }
  const seen = new Set();
  for (const [a, b] of ranges) {
    for (let v = a; v < b; v++) {
      if (hidden && hidden[v]) continue;
      const s = col.str[v];
      if (s != null) seen.add(s);
    }
  }
  return { seen };
}

export function mergeStats(col, list) {
  if (col.kind === "num") {
    return { lo: Math.min(...list.map((s) => s.lo)), hi: Math.max(...list.map((s) => s.hi)) };
  }
  const seen = new Set();
  for (const s of list) for (const x of s.seen) seen.add(x);
  return { seen };
}

export function levelsOf(col, stats) {
  if (col.levels) return col.levels.filter((l) => stats.seen.has(l));
  return [...stats.seen].sort(collator.compare);
}

// Colour of the continuous scale at position t in [0, 1] (linear interpolation of a 256-step ramp); the branch gradient in the shader uses the same formula.
// Same colour as rampAt() written into a shared array, for loops that read the result at once (no allocation per call).
const rampScratch = [0, 0, 0, 255];
export function rampAtShared(ramp, t) {
  const p = Math.min(255, Math.max(0, t * 255));
  const i = Math.min(254, Math.floor(p));
  const f = p - i;
  const a = ramp[i];
  const b = ramp[i + 1];
  rampScratch[0] = Math.round(a[0] + (b[0] - a[0]) * f);
  rampScratch[1] = Math.round(a[1] + (b[1] - a[1]) * f);
  rampScratch[2] = Math.round(a[2] + (b[2] - a[2]) * f);
  return rampScratch;
}

export function rampAt(ramp, t) {
  const p = Math.min(255, Math.max(0, t * 255));
  const i = Math.min(254, Math.floor(p));
  const f = p - i;
  const a = ramp[i];
  const b = ramp[i + 1];
  return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f), 255];
}

const continuousRamp = (palette) => rampColors(paletteColors(palette, DEFAULT_CONTINUOUS), 256);
const unitOf = (stats) => {
  const span = stats.hi - stats.lo;
  return (x) => (x === x ? (span > 0 ? (x - stats.lo) / span : 0.5) : -1);
};

// Map a whole column to N*4 RGBA; nodes outside the range keep opaque black, which is never read.
export function mapColumn(col, { palette = null, naColor = null } = {}, stats, N) {
  const na = hexRgba(naColor || DEFAULT_NA);
  const out = new Uint8Array(N * 4);
  if (col.kind === "num") {
    const ramp = continuousRamp(palette);
    const unit = unitOf(stats);
    for (let v = 0; v < N; v++) {
      const t = unit(col.num[v]);
      out.set(t < 0 ? na : rampAt(ramp, t), v * 4);
    }
    return out;
  }
  const levels = levelsOf(col, stats);
  const cols = discreteColors(palette, levels.length, levels);
  const index = new Map(levels.map((l, i) => [l, i]));
  for (let v = 0; v < N; v++) {
    const s = col.str[v];
    out.set(s != null && index.has(s) ? cols[index.get(s)] : na, v * 4);
  }
  return out;
}

// Dominant colour of internal branches (categorical fields): an internal node takes the level occurring most often among all descendant tips, ties going to the earlier scale level;
// nodes without a valid level get the missing-value colour. Each tip counts once; tips are contiguous in [tipLo, tipLo + tipCount),
// so one prefix sum per level gives the counts of all internal nodes without traversing subtrees. The result is cached per (tree, column, level).
const dominantCache = new WeakMap();

function dominantLevelIndex(col, levels, tree) {
  const key = levels.join("\u0001");
  const hit = dominantCache.get(tree);
  if (hit && hit.col === col && hit.key === key) return hit.best;
  const { n, N, tipLo, tipCount } = tree;
  const index = new Map(levels.map((l, i) => [l, i]));
  const tipLevel = new Int32Array(n);
  const present = new Uint8Array(levels.length);
  for (let v = 0; v < n; v++) {
    const i = index.get(col.str[v]);
    tipLevel[v] = i ?? -1;
    if (i != null) present[i] = 1;
  }
  const best = new Int32Array(N - n).fill(-1);
  const bestCount = new Int32Array(N - n);
  const sum = new Int32Array(n + 1);
  for (let l = 0; l < levels.length; l++) {
    if (!present[l]) continue;
    for (let v = 0; v < n; v++) sum[v + 1] = sum[v] + (tipLevel[v] === l ? 1 : 0);
    for (let v = n; v < N; v++) {
      const c = sum[tipLo[v] + tipCount[v]] - sum[tipLo[v]];
      if (c > bestCount[v - n]) {
        bestCount[v - n] = c;
        best[v - n] = l;
      }
    }
  }
  dominantCache.set(tree, { col, key, best });
  return best;
}

// Copy of `rgba` (result of mapColumn) with internal nodes replaced by the dominant colour.
export function dominantColors(col, { palette = null, naColor = null } = {}, stats, tree, rgba) {
  const levels = levelsOf(col, stats);
  const cols = discreteColors(palette, levels.length, levels);
  const na = hexRgba(naColor || DEFAULT_NA);
  const best = dominantLevelIndex(col, levels, tree);
  const out = rgba.slice();
  for (let v = tree.n; v < tree.N; v++) out.set(best[v - tree.n] >= 0 ? cols[best[v - tree.n]] : na, v * 4);
  return out;
}

// Legend description: colour bar for continuous, list of swatches for categorical.
export function legendOf(col, spec, stats) {
  if (col.kind === "num") {
    const colors = paletteColors(spec.palette, DEFAULT_CONTINUOUS);
    return { title: spec.field, field: spec.field, data: spec.data ?? null, kind: "continuous", lo: stats.lo, hi: stats.hi, ramp: rampColors(colors, 64) };
  }
  const levels = levelsOf(col, stats);
  const cols = discreteColors(spec.palette, levels.length, levels);
  return { title: spec.field, field: spec.field, data: spec.data ?? null, kind: "discrete", items: levels.map((label, i) => ({ label, rgba: cols[i] })) };
}

// Gradient along branches as in R's geom_path (continuous = TRUE): each branch takes the scale positions of its parent and child values.
// A missing parent value makes the branch take the child value; a missing child value makes the whole branch NA (position -1).
export const GRADIENT_STEPS = 49;

export function gradientOf(col, { palette = null, naColor = null } = {}, stats, tree) {
  const unit = unitOf(stats);
  const values = new Float32Array(tree.N * 2);
  for (let v = 0; v < tree.N; v++) {
    const end = unit(col.num[v]);
    const p = tree.parent[v];
    const start = end < 0 || p < 0 ? end : unit(col.num[p]);
    values[v * 2] = start < 0 ? end : start;
    values[v * 2 + 1] = end;
  }
  const ramp = continuousRamp(palette);
  return { values, ramp, rampRgba: Uint8Array.from(ramp.flat()), na: hexRgba(naColor || DEFAULT_NA) };
}

// Colour of segment k (0..GRADIENT_STEPS-1): value at the segment start, matching R's 50-point path where each segment takes the start colour.
export function gradientStepColor(g, v, k) {
  const t0 = g.values[v * 2];
  const t1 = g.values[v * 2 + 1];
  if (t1 < 0) return g.na;
  return rampAt(g.ramp, t0 + ((t1 - t0) * k) / GRADIENT_STEPS);
}

// Like gradientStepColor() but returns a packed RGBA integer (0xRRGGBBAA) for per-segment comparison in exports, without allocating arrays.
export function gradientStepKey(g, v, k) {
  const t0 = g.values[v * 2];
  const t1 = g.values[v * 2 + 1];
  const c = g.rampRgba;
  if (t1 < 0) return ((g.na[0] << 24) | (g.na[1] << 16) | (g.na[2] << 8) | g.na[3]) >>> 0;
  const p = Math.min(255, Math.max(0, (t0 + ((t1 - t0) * k) / GRADIENT_STEPS) * 255));
  const i = Math.min(254, Math.floor(p));
  const f = p - i;
  const o = i * 4;
  const ch = (j) => Math.round(c[o + j] + (c[o + 4 + j] - c[o + j]) * f);
  return ((ch(0) << 24) | (ch(1) << 16) | (ch(2) << 8) | 255) >>> 0;
}
