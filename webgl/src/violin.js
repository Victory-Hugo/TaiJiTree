// Statistics of peripheral violins and ridges: exact Gaussian kernel density, width normalisation and quantile lines. Rules match R/add_extra_violin.R item by item.
export const VIOLIN_POINTS = 128;
export const VIOLIN_SCALES = ["width", "area", "count"];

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

// bw is "nrd0" (default), "nrd" or a positive number; in degenerate cases it falls back to sd, abs(y[0]), 1 in turn (as stats::bw.nrd0).
export function violinBandwidth(values, bw = "nrd0") {
  if (typeof bw === "number") return bw;
  const n = values.length;
  let mean = 0;
  for (const v of values) mean += v;
  mean /= n;
  let ss = 0;
  for (const v of values) ss += (v - mean) * (v - mean);
  const spread = Math.sqrt(ss / (n - 1));
  const sorted = Float64Array.from(values).sort();
  const iqr = quantile7(sorted, 0.75) - quantile7(sorted, 0.25);
  let low = Math.min(spread, iqr / 1.34);
  if (!low) {
    low = spread;
    if (!low) low = Math.abs(values[0]);
    if (!low) low = 1;
  }
  return (bw === "nrd" ? 1.06 : 0.9) * low * n ** -0.2;
}

export function violinDensity(values, { bw = "nrd0", adjust = 1, trim = true, points = VIOLIN_POINTS } = {}) {
  const h = violinBandwidth(values, bw) * adjust;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (!trim) {
    lo -= 3 * h;
    hi += 3 * h;
  }
  const m = points;
  const y = new Float64Array(m);
  const density = new Float64Array(m);
  const norm = 1 / (h * Math.sqrt(2 * Math.PI) * values.length);
  for (let i = 0; i < m; i++) {
    const g = lo + ((hi - lo) * i) / (m - 1);
    let s = 0;
    for (const v of values) {
      const z = (g - v) / h;
      s += Math.exp(-0.5 * z * z);
    }
    y[i] = g;
    density[i] = s * norm;
  }
  return { y, density };
}

// First position where the cumulative distribution (trapezoid rule) reaches p, interpolated linearly within the segment.
export function violinQuantiles(y, density, probs) {
  const m = y.length;
  const cdf = new Float64Array(m);
  for (let i = 1; i < m; i++) cdf[i] = cdf[i - 1] + ((y[i] - y[i - 1]) * (density[i] + density[i - 1])) / 2;
  const total = cdf[m - 1];
  for (let i = 0; i < m; i++) cdf[i] /= total;
  return probs.map((p) => {
    let j = 0;
    while (j < m && cdf[j] < p - 1e-12) j++;
    if (j === 0 || cdf[j] === cdf[j - 1]) return y[j];
    return y[j - 1] + ((y[j] - y[j - 1]) * (p - cdf[j - 1])) / (cdf[j] - cdf[j - 1]);
  });
}

// curves: [{ node, y, density, n }]; writes the width of each curve (violinwidth of ggplot2::stat_ydensity).
export function violinWidths(curves, scale) {
  let top = 0;
  let nMax = 0;
  for (const c of curves) {
    c.max = Math.max(...c.density);
    top = Math.max(top, c.max);
    nMax = Math.max(nMax, c.n ?? 0);
  }
  for (const c of curves) {
    const k = scale === "area" ? 1 / top : scale === "count" ? (1 / top) * (c.n / nMax) : 1 / c.max;
    c.width = Float64Array.from(c.density, (d) => d * k);
  }
  return curves;
}

// Width of a curve at a position (linear interpolation).
export function violinWidthAt(c, at) {
  const { y, width } = c;
  let j = 1;
  while (j < y.length - 1 && y[j] < at) j++;
  const f = (at - y[j - 1]) / (y[j] - y[j - 1]);
  return width[j - 1] + (width[j] - width[j - 1]) * f;
}

// Blend towards white; saturation = 1 keeps the original colour.
export const saturate = (c, s) => (s === 1 ? c : [0, 1, 2].map((i) => Math.round((1 - s) * 255 + s * c[i])).concat(c.length > 3 ? [c[3]] : []));
