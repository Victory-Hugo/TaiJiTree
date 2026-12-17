import { extendedBreaks, formatBreaks } from "./ticks.js";
import { labelPx, GG_PT, PT_PX } from "./styles.js";
import { fontCss } from "./fonts.js";
import { LINETYPES, linetypeName } from "./linetypes.js";
import { resolveTimeAxis } from "./timeaxis.js";

// add_scale_grid(): reference lines on the active branch-length scale. The scale is the layout's own distance from
// the root (tree.x, whatever branch-length mode produced it), so the grid follows the layout and the branch lengths.
export const SCALE_GRID_LAYOUTS = ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular"];
export const SCALE_GRID_SIDES = ["bottom", "top", "left", "right"];

const POLAR = ["circular", "fan", "radial", "inward_circular"];
const ARC_DEGREES = 360;
const POLAR_AXIS = { right: 0, top: Math.PI / 2, left: Math.PI, bottom: (3 * Math.PI) / 2 };
const POLAR_JUST = { top: [0.5, -0.3], bottom: [0.5, 1.3], right: [-0.15, 0.5], left: [1.15, 0.5] };

export const scaleGridSides = (layout) => (POLAR.includes(layout) ? SCALE_GRID_SIDES : layout === "dendrogram" ? ["left", "right"] : ["bottom", "top"]);
export const scaleGridDefaultSide = (layout) => (layout === "dendrogram" ? "left" : layout === "fan" ? "right" : POLAR.includes(layout) ? "top" : "bottom");

export const MAX_INTERVAL_TICKS = 500;

// Multiples of `interval` inside [lo, hi]; null when the interval is unusable or would draw more than MAX_INTERVAL_TICKS.
export function intervalTicks(lo, hi, interval) {
  if (!(Number.isFinite(interval) && interval > 0)) return [];
  const eps = 1e-9 * Math.max(1, Math.abs(lo), Math.abs(hi));
  const first = Math.ceil((lo - eps) / interval);
  const last = Math.floor((hi + eps) / interval);
  if (last - first + 1 > MAX_INTERVAL_TICKS) return null;
  const out = [];
  for (let k = first; k <= last; k++) out.push(Number((k * interval).toPrecision(12)) + 0);
  return out;
}

// The axis values the grid is drawn at. Manual positions and interval ticks combine (sorted, unique); with neither,
// round values over the axis range ([0, tree depth] on the branch-length scale) as ggplot2's continuous axis picks them.
export function scaleGridPositions(depth, position, axis = null, interval = null) {
  const manual = Array.isArray(position) ? position.filter(Number.isFinite) : [];
  const [lo, hi] = (axis ? [axis.toValue(0), axis.toValue(depth)] : [0, depth]).sort((a, b) => a - b);
  const stepped = Number.isFinite(interval) && interval > 0 ? intervalTicks(lo, hi, interval) ?? [] : [];
  if (manual.length || stepped.length || (Number.isFinite(interval) && interval > 0)) {
    return [...new Set([...manual, ...stepped])].sort((a, b) => a - b);
  }
  const eps = 1e-9 * Math.max(1, Math.abs(lo), Math.abs(hi));
  return extendedBreaks(lo, hi, 5).filter((b) => b >= lo - eps && b <= hi + eps);
}

// Where the unit caption sits relative to its anchor: one line outside the tick labels.
const unitJust = (layout, side) => {
  if (layout === "dendrogram") return [side === "left" ? 1 : 0, 2.2];
  if (POLAR.includes(layout)) return { top: [0.5, -1.6], bottom: [0.5, 2.6], right: [-0.15, 2], left: [1.15, 2] }[side];
  return [0.5, side === "bottom" ? 2.4 : -1.4];
};

// Geometry in world coordinates, the same one R's scale_grid_geometry() builds:
//   lines  [x0, y0, x1, y1]       straight lines (linear layouts)
//   paths  Float64Array pairs      circles / arcs around the origin (polar layouts)
//   labels { x, y, text, hjust, vjust }
//   unit   { x, y, text, hjust, vjust } | null
// Null when the layout has no distance axis or the time axis settings cannot be resolved.
export function scaleGridGeometry(app, st) {
  const { scene, tree, lay } = app;
  // The geometry follows the scene: a rectangular-family layout drawn transposed (see orient.js) has the dendrogram's.
  const layout = scene.swap ? "dendrogram" : scene.name === "dendrogram" ? "rectangular" : scene.name;
  if (!SCALE_GRID_LAYOUTS.includes(layout)) return null;
  const axis = resolveTimeAxis(app, st);
  if (!axis.ok) return null;
  const depth = tree.maxX[tree.root];
  const values = scaleGridPositions(depth, st.position, axis, st.interval);
  const positions = values.map(axis.toDepth);
  const side = scaleGridSides(layout).includes(st.labelPosition) ? st.labelPosition : scaleGridDefaultSide(layout);
  const out = { lines: [], paths: [], labels: [], unit: null, side };
  const showLabels = st.labels !== false;
  const labelsOf = (shown) => (Array.isArray(st.labels) && st.labels.length === shown.length ? st.labels : formatBreaks(shown));
  const caption = (x, y) => {
    if (!showLabels || !axis.unit) return;
    const [hjust, vjust] = unitJust(layout, side);
    out.unit = { x, y, text: axis.unit, hjust, vjust };
  };

  if (POLAR.includes(layout)) {
    const rin = layout === "inward_circular" ? 1.25 * depth : 0;
    const radius = (value) => (rin ? rin - value : value);
    const keep = positions.map((value) => radius(value) > 0);
    const at = positions.filter((_, i) => keep[i]);
    if (!at.length) return out;
    const text = labelsOf(values.filter((_, i) => keep[i]));
    const gap = (scene.open ?? 0);
    const span = layout === "fan" && st.extent !== "panel" ? [gap / 2, 2 * Math.PI - gap / 2] : [0, 2 * Math.PI];
    const n = Math.max(2, Math.ceil(((span[1] - span[0]) / (2 * Math.PI)) * ARC_DEGREES) + 1);
    const angle = POLAR_AXIS[side];
    const [hjust, vjust] = POLAR_JUST[side];
    at.forEach((value, i) => {
      const rho = radius(value);
      const path = new Float64Array(n * 2);
      for (let k = 0; k < n; k++) {
        const theta = span[0] + (k / (n - 1)) * (span[1] - span[0]);
        path[2 * k] = rho * Math.cos(theta);
        path[2 * k + 1] = -rho * Math.sin(theta);
      }
      out.paths.push(path);
      if (showLabels) out.labels.push({ x: rho * Math.cos(angle), y: -rho * Math.sin(angle), text: text[i], hjust, vjust });
    });
    const outer = Math.max(...at.map(radius));
    caption(outer * Math.cos(angle), -outer * Math.sin(angle));
    return out;
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (let u = 0; u < tree.N; u++) {
    if (lay.hidden[u]) continue;
    // A collapsed clade occupies its whole row span, which can reach past its own node row.
    lo = Math.min(lo, lay.collapsed[u] ? Math.min(lay.y[u], lay.start[u]) : lay.y[u]);
    hi = Math.max(hi, lay.collapsed[u] ? Math.max(lay.y[u], lay.start[u] + lay.alloc[u] - 1) : lay.y[u]);
  }
  const span = hi - lo;
  const pad = st.extent === "panel" ? 0.05 * span : 0;
  const gap = 0.02 * (span > 0 ? span : 1);
  if (!positions.length) return out;
  const at = positions;
  const text = labelsOf(values);
  lo -= pad;
  hi += pad;
  const swap = scene.swap;
  at.forEach((value, i) => {
    out.lines.push(swap ? [lo, value, hi, value] : [value, lo, value, hi]);
    if (!showLabels) return;
    if (swap) out.labels.push({ x: side === "left" ? lo - gap : hi + gap, y: value, text: text[i], hjust: side === "left" ? 1 : 0, vjust: 0.5 });
    else out.labels.push({ x: value, y: side === "bottom" ? lo - gap : hi + gap, text: text[i], hjust: 0.5, vjust: side === "bottom" ? 1 : 0 });
  });
  if (swap) caption(side === "left" ? lo - gap : hi + gap, Math.min(...at));
  else caption((Math.min(...at) + Math.max(...at)) / 2, side === "bottom" ? lo - gap : hi + gap);
  return out;
}

// Label offsets are in points on screen (right / up positive); anything non-finite counts as 0.
export const labelShift = (st) => [Number.isFinite(st.labelOffsetX) ? st.labelOffsetX : 0, Number.isFinite(st.labelOffsetY) ? st.labelOffsetY : 0];

const rgba = (c, alpha = 1) => `rgba(${c[0]},${c[1]},${c[2]},${((c[3] ?? 255) / 255) * alpha})`;

export function drawScaleGrid(app, ctx, v, layer) {
  const st = layer.params;
  const geom = scaleGridGeometry(app, st);
  if (!geom) return;
  const X = (wx) => v.screenX(wx);
  const dash = LINETYPES[linetypeName(st.linetype)];
  const width = st.linewidth * GG_PT;
  if (dash && width > 0) {
    ctx.save();
    ctx.lineWidth = width;
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
    ctx.setLineDash(dash.map((d) => d * width));
    ctx.strokeStyle = rgba(st.colorRgba, st.alpha);
    for (const [x0, y0, x1, y1] of geom.lines) {
      ctx.beginPath();
      ctx.moveTo(X(x0), v.screenY(y0));
      ctx.lineTo(X(x1), v.screenY(y1));
      ctx.stroke();
    }
    for (const p of geom.paths) {
      ctx.beginPath();
      ctx.moveTo(X(p[0]), v.screenY(p[1]));
      for (let k = 2; k < p.length; k += 2) ctx.lineTo(X(p[k]), v.screenY(p[k + 1]));
      ctx.stroke();
    }
    ctx.restore();
  }
  if (!geom.labels.length && !geom.unit) return;
  const ts = app.textStyle(st);
  const size = labelPx(ts);
  ctx.save();
  ctx.font = fontCss(ts, size);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = rgba(st.labelRgba);
  const [dx, dy] = labelShift(st).map((d) => d * PT_PX);
  for (const l of geom.unit ? [...geom.labels, geom.unit] : geom.labels) {
    const px = X(l.x) + dx;
    const py = v.screenY(l.y) - dy;
    ctx.fillText(l.text, px - l.hjust * ctx.measureText(l.text).width, py + (l.vjust - 0.5) * size);
  }
  ctx.restore();
}
