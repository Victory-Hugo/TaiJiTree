import { axisTicks } from "./ticks.js";
import { GG_PT } from "./styles.js";
import { fontCss } from "./fonts.js";
import { orientIsDefault } from "./orient.js";

export const THEME_PRESETS = ["void", "tree2", "dendrogram"];
export const THEME_DEFAULT = { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7 };
// The distance axis means branch length only where x is the tree depth.
export const AXIS_LAYOUTS = ["rectangular", "slanted"];

const PT_PX = 96 / 72;
const TICK_PX = 2.75 * PT_PX;
const GAP_PX = 2.2 * PT_PX;

export const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// The plotting area ggplot2 builds around the tree: the extent of the visible nodes expanded by 5% on both axes.
export function panelRange(tree, lay) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let u = 0; u < tree.N; u++) {
    if (lay.hidden[u]) continue;
    x0 = Math.min(x0, tree.x[u]);
    x1 = Math.max(x1, tree.x[u]);
    y0 = Math.min(y0, lay.y[u]);
    y1 = Math.max(y1, lay.y[u]);
  }
  const ex = (x1 - x0) * 0.05;
  const ey = (y1 - y0) * 0.05;
  return { x: [x0 - ex, x1 + ex], y: [y0 - ey, y1 + ey] };
}

// adjust_tree_theme("tree2" | "dendrogram"): a bottom axis along the panel with ticks, labels and the title "x", and for
// "dendrogram" a frame around the panel; drawn on the canvas, in the figure's colours.
export function treeAxisRange(app) {
  const range = panelRange(app.tree, app.lay);
  if (app.layers?.some(l => l.visible && l.type.startsWith("extra_") && l.params.axis && !app.built.get(l.id)?.error)) {
    let lo = Infinity;
    for (let tip = 0; tip < app.tree.n; tip++) if (!app.lay.hidden[tip]) lo = Math.min(lo, app.lay.y[tip]);
    if (Number.isFinite(lo)) range.y[0] = lo - 0.5;
  }
  return range;
}

export function drawAxis(app, ctx, v) {
  const { preset, fgcolor, fontsize } = app.theme ?? THEME_DEFAULT;
  if (preset === "void" || !AXIS_LAYOUTS.includes(app.scene.name) || !orientIsDefault(app.orient)) return;
  const { x, y } = treeAxisRange(app);
  const X = (wx) => v.screenX(wx);
  const left = X(x[0]);
  const right = X(x[1]);
  const top = v.screenY(y[1]);
  const bottom = v.screenY(y[0]);
  const lw = 0.5 * GG_PT;
  ctx.save();
  ctx.strokeStyle = fgcolor;
  ctx.fillStyle = fgcolor;
  ctx.lineWidth = lw;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  if (preset === "dendrogram") {
    ctx.beginPath();
    ctx.rect(Math.min(left, right), Math.min(top, bottom), Math.abs(right - left), Math.abs(bottom - top));
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(left, bottom);
  ctx.lineTo(right, bottom);
  const { breaks, labels } = axisTicks(x[0], x[1]);
  breaks.forEach((b) => {
    ctx.moveTo(X(b), bottom);
    ctx.lineTo(X(b), bottom + TICK_PX);
  });
  ctx.stroke();
  const size = fontsize * PT_PX;
  ctx.font = fontCss({ family: app.font.family }, size);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const labelY = bottom + TICK_PX + GAP_PX + size / 2;
  breaks.forEach((b, i) => ctx.fillText(labels[i], X(b), labelY));
  ctx.fillText("x", (left + right) / 2, labelY + size / 2 + 2.75 * PT_PX + size / 2);
  ctx.restore();
}
