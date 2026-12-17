import { formatBreaks } from "./ticks.js";
import { fontCss } from "./fonts.js";
import { LINEWIDTH_PX } from "./annotations.js";

// add_scale_bar(): a bar of one branch length along the distance-from-root direction, next to the bounding box of the
// drawn nodes. Geometry is the one R's scale_bar_geometry() builds, in the world coordinates of the scene (before any
// view transformation), so the bar follows the tree through zooming and every export.
export const SCALE_BAR_POSITIONS = ["bottom_left", "bottom_right", "top_left", "top_right"];
const PT_PX = 96 / 72;
const LINEAR = ["rectangular", "slanted"];

export function niceScaleLength(depth) {
  const target = depth / 5;
  const unit = 10 ** Math.floor(Math.log10(target));
  const base = target / unit;
  return unit * (base >= 5 ? 5 : base >= 2 ? 2 : 1);
}

// Why the bar cannot be drawn, as an i18n key; null when it can.
export function scaleBarUnavailable(app) {
  return app.branchMode && app.branchMode.mode !== "tree" ? "bar.notNative" : null;
}

export function scaleBarGeometry(app, st) {
  const { scene, tree, lay } = app;
  if (scaleBarUnavailable(app)) return null;
  const depth = tree.maxX[tree.root];
  const length = Number.isFinite(st.length) && st.length > 0 ? st.length : niceScaleLength(depth > 0 ? depth : 1);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let v = 0; v < tree.N; v++) {
    if (lay.hidden[v]) continue;
    const [x, y] = scene.point(v);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (!(x0 <= x1)) return null;
  const position = SCALE_BAR_POSITIONS.includes(st.position) ? st.position : "bottom_left";
  const bottom = position.startsWith("bottom");
  const left = position.endsWith("left");
  const vertical = !!scene.swap;
  let across = vertical ? x1 - x0 : LINEAR.includes(scene.name) ? y1 - y0 : Math.max(x1 - x0, y1 - y0);
  if (!(across > 0)) across = 1;
  const gap = 0.04 * across;
  const tick = 0.012 * across;
  const up = !!scene.flipY;
  const toBottom = up ? -1 : 1;
  // Visual left and right: with the x axis flipped (see orient.js) the world's maximum is on the left of the screen.
  const dirX = scene.flipX ? -1 : 1;
  const leftEdge = scene.flipX ? x1 : x0;
  const rightEdge = scene.flipX ? x0 : x1;
  let text = formatBreaks([length])[0];
  if (typeof st.unit === "string" && st.unit) text += ` ${st.unit}`;
  const segs = [];
  let label;
  if (vertical) {
    const xx = left ? leftEdge - dirX * gap : rightEdge + dirX * gap;
    const edge = bottom ? (up ? y0 : y1) : up ? y1 : y0;
    // The lower end (on screen) first, as R draws it.
    const ya = bottom ? edge : edge + toBottom * length;
    const yb = bottom ? edge - toBottom * length : edge;
    segs.push([xx, ya, xx, yb], [xx - tick, ya, xx + tick, ya], [xx - tick, yb, xx + tick, yb]);
    label = { x: left ? xx - dirX * 1.5 * tick : xx + dirX * 1.5 * tick, y: (ya + yb) / 2, text, hjust: left ? 1 : 0, vjust: 0.5 };
  } else {
    const edge = bottom ? (up ? y0 : y1) : up ? y1 : y0;
    const yy = bottom ? edge + toBottom * gap : edge - toBottom * gap;
    const xa = left ? leftEdge : rightEdge - dirX * length;
    const xb = xa + dirX * length;
    const out = bottom ? toBottom : -toBottom;
    segs.push([xa, yy, xb, yy], [xa, yy - tick, xa, yy + tick], [xb, yy - tick, xb, yy + tick]);
    label = { x: left ? xa : xb, y: yy + out * 1.5 * tick, text, hjust: left ? 0 : 1, vjust: bottom ? 1 : 0 };
  }
  return { length, segs, label };
}

const rgba = (c) => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] ?? 255) / 255})`;

export function drawScaleBar(app, ctx, v, layer) {
  const st = layer.params;
  const g = scaleBarGeometry(app, st);
  if (!g) return;
  const X = (wx) => v.screenX(wx);
  const color = rgba(st.colorRgba);
  const width = st.linewidth * LINEWIDTH_PX;
  ctx.save();
  if (width > 0) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "butt";
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const [ax, ay, bx, by] of g.segs) {
      ctx.moveTo(X(ax), v.screenY(ay));
      ctx.lineTo(X(bx), v.screenY(by));
    }
    ctx.stroke();
  }
  const ts = app.textStyle(st);
  const size = (ts.fontsize === "auto" ? 6 : ts.fontsize) * PT_PX;
  ctx.font = fontCss(ts, size);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  const l = g.label;
  ctx.fillText(l.text, X(l.x) - l.hjust * ctx.measureText(l.text).width, v.screenY(l.y) + (l.vjust - 0.5) * size);
  ctx.restore();
}
