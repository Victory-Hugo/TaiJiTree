import { labelOf, idOf } from "./model.js";
import { labelPx, labelLayout, colorOf, GG_PT, MAX_LABELS } from "./styles.js";
import { tipLocalColors } from "./localstyle.js";
import { inheritedLabels } from "./layers.js";
import { LINETYPES, linetypeName } from "./linetypes.js";
import { LINEWIDTH_PX, cladeLabelJust } from "./annotations.js";
import { drawAxis } from "./theme.js";
import { drawExtra2d } from "./extra.js";
import { drawScaleGrid } from "./scalegrid.js";
import { drawScaleBar } from "./scalebar.js";
import { fontCss } from "./fonts.js";
import { flipPose, relativeFlips } from "./orient.js";

const CLADE_LABEL_GAP_PX = 96 / 25.4;

export { LINETYPES, LINETYPE_NAMES, linetypeName } from "./linetypes.js";

export const BRANCH_LENGTH_LAYOUTS = ["rectangular", "slanted"];
export const ROOT_EDGE_LAYOUTS = ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular"];

export function strokePx(app, linewidth) {
  const lw = linewidth === "auto" ? app.lineWidth : linewidth;
  return lw === "auto" ? 1 : lw * GG_PT;
}

export function roundTo(x, digits) {
  return String(Number(x.toFixed(Math.min(Math.max(digits, 0), 20))));
}

export function rootEdgeLength(st) {
  return st.rootedge > 0 ? st.rootedge : null;
}

// End point of the root edge (world coordinates), same direction as R's root_edge_segment_data: left in horizontal layouts, up in dendrogram, radially outward in inward_circular.
export function rootEdgeSegment(app, st) {
  const { scene, tree, lay } = app;
  const len = rootEdgeLength(st);
  if (!len || !ROOT_EDGE_LAYOUTS.includes(scene.name) || lay.hidden[tree.root]) return null;
  const [x, y] = scene.point(tree.root);
  if (scene.swap) return [x, y, x, y - len];
  if (scene.name === "inward_circular") {
    const r = Math.hypot(x, y);
    return r > 0 ? [x, y, x + (len * x) / r, y + (len * y) / r] : [x, y, x - len, y];
  }
  return [x, y, x - len, y];
}

function colorKey(st, v) {
  return st.mapped && st.rgba ? colorOf(st, v) : colorOf(st, 0);
}

function strokeGroups(ctx, groups, width, dash, cap) {
  ctx.lineWidth = width;
  ctx.lineCap = cap;
  ctx.setLineDash(dash.map((d) => d * width));
  for (const [color, c] of groups) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let i = 0; i < c.length; i += 4) {
      ctx.moveTo(c[i], c[i + 1]);
      ctx.lineTo(c[i + 2], c[i + 3]);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

const rgbaText = (c, alpha = 1) => `rgba(${c[0]},${c[1]},${c[2]},${(c[3] ?? 255) / 255 * alpha})`;

export function drawStyledText(ctx, text, x, y, size, hjust, vjust, st, foreground) {
  const w = ctx.measureText(text).width;
  const tx = x - hjust * w;
  const ty = y + (vjust - 0.5) * size;
  if (st.box) {
    const pad = 0.25 * size;
    ctx.fillStyle = rgbaText(st.boxRgba, st.alpha ?? 1);
    ctx.strokeStyle = st.boxBorderRgba ? rgbaText(st.boxBorderRgba, st.alpha ?? 1) : foreground;
    ctx.lineWidth = (st.boxLinewidth ?? 0.25) * GG_PT;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(tx - pad, ty - size / 2 - pad, w + pad * 2, size + pad * 2, size * 0.15);
    else ctx.rect(tx - pad, ty - size / 2 - pad, w + pad * 2, size + pad * 2);
    if (st.boxFillEnabled !== false) ctx.fill();
    if (st.boxBorder !== false && ctx.lineWidth > 0) ctx.stroke();
  }
  ctx.fillStyle = foreground;
  ctx.fillText(text, tx, ty);
}

// Per-node text: all nodes when full, otherwise only nodes in the viewport, limited in number.
function drawNodeTexts(app, ctx, v, full, layerStyle, from, to, textOf, pointOf, hjust, vjust, only = null) {
  const { scene, lay } = app;
  const st = app.textStyle(layerStyle);
  const size = labelPx(st, scene.spacing(v));
  ctx.font = fontCss(st, size);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  // Upright text of a mirrored picture: the anchor is mirrored with it (see orient.js).
  const { fx, fy } = relativeFlips(scene, v);
  if (fx) hjust = 1 - hjust;
  if (fy) vjust = 1 - vjust;
  let drawn = 0;
  for (let n = from; n < to; n++) {
    if (lay.hidden[n] || (only && !only.has(n))) continue;
    const p = pointOf(n);
    if (!p) continue;
    const px = v.screenX(p[0]);
    const py = v.screenY(p[1]);
    if (!full && (px < -50 || px > v.w + 50 || py < -20 || py > v.h + 20)) continue;
    ctx.fillStyle = colorKey(st, n);
    drawStyledText(ctx, textOf(n), px, py, size, hjust, vjust, st, colorKey(st, n));
    if (!full && ++drawn >= MAX_LABELS) break;
  }
}

const framed = (ctx, dpr, draw) => {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
  ctx.restore();
};

function drawRootEdge(app, ctx, v, re) {
  const dash = LINETYPES[linetypeName(re.linetype)];
  const seg = dash && rootEdgeSegment(app, re);
  if (!seg) return;
  const [r, g, b, a] = re.colorRgba;
  const color = `rgba(${r},${g},${b},${(a / 255) * re.alpha})`;
  strokeGroups(ctx, [[color, [v.screenX(seg[0]), v.screenY(seg[1]), v.screenX(seg[2]), v.screenY(seg[3])]]], strokePx(app, re.linewidth), dash, re.lineend);
}

function drawTipPointLines(app, ctx, v, full, layer) {
  const pl = layer.params;
  const dash = LINETYPES[linetypeName(pl.linetype)];
  if (!dash) return;
  const { scene } = app;
  const labels = inheritedLabels(app.layers, layer);
  const src = pl.inherit && labels ? labels.params : pl;
  const align = !!labels?.params.align;
  const groups = new Map();
  const tips = full ? full.shown : scene.tipsInView(v, MAX_LABELS * 2);
  for (const t of tips) {
    if (app.lay.hidden[t]) continue;
    const [x, y] = scene.point(t);
    const [ex, ey] = scene.tipLabel(t, v, align);
    const key = colorKey(src, t);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(v.screenX(x), v.screenY(y), ex, ey);
  }
  strokeGroups(ctx, groups, strokePx(app, pl.linewidth), dash, "butt");
}

// The nodes a point or label layer draws when it draws only some (R's data = filter_rows(...)), else null.
const subsets = new WeakMap();
function drawnNodes(st) {
  if (!st.nodes) return null;
  if (!subsets.has(st.nodes)) subsets.set(st.nodes, new Set(st.nodes));
  return subsets.get(st.nodes);
}

function drawNodeLabels(app, ctx, v, full, nl) {
  const { tree, scene } = app;
  const { n, N } = tree;
  if (N <= n) return;
  const text = (u) => {
    const l = labelOf(tree, u);
    return l !== "" ? l : String(idOf(tree, u));
  };
  drawNodeTexts(app, ctx, v, full, nl, n, N, text, (u) => scene.point(u), nl.hjust, nl.vjust ?? 0.5, drawnNodes(nl));
}

function drawBranchLengths(app, ctx, v, full, bl) {
  const { tree, scene } = app;
  if (!BRANCH_LENGTH_LAYOUTS.includes(scene.name)) return;
  const point = (u) => {
    if (u === tree.root) return null;
    const [x, y] = scene.point(u);
    const [px, py] = scene.point(tree.parent[u]);
    return scene.swap ? [x, (py + y) / 2] : [(px + x) / 2, y];
  };
  drawNodeTexts(app, ctx, v, full, bl, 0, tree.N, (u) => roundTo(tree.branch[u], bl.digits), point, 0.5, bl.vjust);
}

// The glyph raster cache of rotated text is keyed by font size and rotation matrix; automatic font size changes every frame with zoom,
// so each rotated label would be rasterised again every frame (about 1 ms), while panning keeps the size and is unaffected.
// Rotated labels on screen are therefore rendered to a bitmap of fixed font size and then drawn scaled and rotated.
const LABEL_REF_PX = labelPx({ fontsize: "auto" });
const SANS = { family: "sans" };
const LABEL_BITMAP_BYTES = 48 * 2 ** 20;
const labelBitmaps = new Map();
let labelBitmapBytes = 0;
let labelMeasure = null;

function labelBitmap(text, fill, halo, dpr, style = SANS) {
  const face = fontCss(style, LABEL_REF_PX * dpr);
  const key = `${dpr}\n${face}\n${fill}\n${halo}\n${text}`;
  const hit = labelBitmaps.get(key);
  if (hit) return hit;
  labelMeasure ??= document.createElement("canvas").getContext("2d");
  const font = face;
  labelMeasure.font = font;
  const pad = Math.ceil(3 * dpr);
  const w = Math.ceil(labelMeasure.measureText(text).width) + 2 * pad;
  const h = Math.ceil(LABEL_REF_PX * dpr * 1.4) + 2 * pad;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  g.font = font;
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.lineWidth = 3 * dpr;
  g.strokeStyle = halo;
  g.fillStyle = fill;
  g.strokeText(text, pad, h / 2);
  g.fillText(text, pad, h / 2);
  const entry = { canvas, w, h, pad };
  labelBitmaps.set(key, entry);
  labelBitmapBytes += w * h * 4;
  for (const [k, e] of labelBitmaps) {
    if (labelBitmapBytes <= LABEL_BITMAP_BYTES) break;
    labelBitmaps.delete(k);
    labelBitmapBytes -= e.w * e.h * 4;
  }
  return entry;
}

// ctx is already translated to the label anchor and rotated; equivalent to fillText with textAlign, middle baseline and the dy offset.
function drawLabelBitmap(ctx, dpr, text, fill, halo, size, align, dy, style) {
  const e = labelBitmap(text, fill, halo, dpr, style);
  const k = size / LABEL_REF_PX / dpr;
  const anchor = align === "right" ? e.w - e.pad : align === "center" ? e.w / 2 : e.pad;
  ctx.drawImage(e.canvas, -anchor * k, dy - (e.h / 2) * k, e.w * k, e.h * k);
}

// Tip labels of one layer. `full` carries the label spec and tips chosen for an export view.
function drawTipLabels(app, ctx, v, full, layer) {
  const { scene, tree } = app;
  const style = app.textStyle(layer.params);
  const set = full?.labelSets?.get(layer.id);
  const spec = full ? set?.spec : labelLayout(style, scene.spacing(v));
  if (!spec) return;
  ctx.font = fontCss(style, spec.size);
  const fillBase = colorOf(style, 0);
  const local = tipLocalColors(app);
  ctx.fillStyle = fillBase;
  ctx.strokeStyle = app.theme?.bgcolor ?? "rgba(255,255,255,0.85)";
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.textBaseline = "middle";
  // The pose the flips of a mirrored picture give a label: its anchor mirrors with it, the reading direction stays.
  const flips = relativeFlips(scene, v);
  const pose = flipPose(scene.swap ? Math.PI / 2 : 0, style.hjust ?? 0, style.vjust ?? 0.5, flips.fx, flips.fy);
  const hjust = style.hjust == null ? null : scene.iso ? style.hjust : pose.hjust;
  const vjust = style.vjust == null ? null : scene.iso ? style.vjust : pose.vjust;
  const manualH = hjust != null && !scene.iso && !scene.swap;
  const bitmaps = !full && ctx.canvas && ctx.canvas === app.overlay && app.exportRatio == null && style.fontsize === "auto" && !style.box;
  const halo = ctx.strokeStyle;
  const shown = app.tipNames();
  const textOf = (t) => shown?.[t] ?? labelOf(tree, t);
  const text = (s, x, y, vj) => {
    const dy = vj != null ? (vj - 0.5) * spec.size : 0;
    if (style.box) {
      const h = manualH ? hjust : ctx.textAlign === "right" ? 1 : ctx.textAlign === "center" ? 0.5 : 0;
      const foreground = ctx.fillStyle;
      ctx.save(); ctx.textAlign = "left";
      drawStyledText(ctx, s, x, y, spec.size, h, vj ?? 0.5, style, foreground);
      ctx.restore();
    } else {
      if (manualH) x -= hjust * ctx.measureText(s).width;
      ctx.strokeText(s, x, y + dy);
      ctx.fillText(s, x, y + dy);
    }
  };
  const only = drawnNodes(layer.params);
  for (const t of full ? set.tips : scene.tipsInView(v, scene.name === "ape" ? 400 : MAX_LABELS * spec.step)) {
    if (t % spec.step || (only && !only.has(t))) continue;
    const [px, py, angle, align, flipped] = scene.tipLabel(t, v, style.align);
    if (local) ctx.fillStyle = local[t] ?? (style.mapped ? colorOf(style, t) : fillBase);
    else if (style.mapped) ctx.fillStyle = colorOf(style, t);
    // In polar layouts vjust is interpreted along the angular direction; flipped labels are mirrored, as R's polar_vjust().
    const vj = vjust != null && (!!flipped !== !!scene.mirror) ? 1 - vjust : vjust;
    ctx.textAlign = manualH ? "left" : align;
    if (angle) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(angle);
      if (bitmaps) drawLabelBitmap(ctx, app.pixelRatio(), textOf(t), ctx.fillStyle, halo, spec.size, ctx.textAlign, vj != null ? (vj - 0.5) * spec.size : 0, style);
      else text(textOf(t), 0, 0, vj);
      ctx.restore();
    } else text(textOf(t), px, py, vj);
  }
  ctx.textAlign = "left";
}

// Clade-label text of one layer (the bar is a GL operation of the same layer).
function drawCladeText(app, ctx, dpr, v, full, layer) {
  const texts = app.built.get(layer.id)?.texts ?? [];
  const st = app.textStyle(layer.params);
  const size = st.fontsize === "auto" ? 12 : st.fontsize * (96 / 72);
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const a of texts) {
    const px = v.screenX(a.x);
    const py = v.screenY(a.y);
    if (!full && (px < -200 || px > v.w + 200 || py < -200 || py > v.h + 200)) continue;
    ctx.setTransform(dpr, 0, 0, dpr, px * dpr, py * dpr);
    ctx.rotate((-a.angle * Math.PI) / 180);
    ctx.font = fontCss(st, size);
    const w = ctx.measureText(a.label).width;
    const out = a.out ? [v.screenX(a.x + a.out[0]) - px, v.screenY(a.y + a.out[1]) - py] : [1, 0];
    const just = cladeLabelJust(a, out, w, size, CLADE_LABEL_GAP_PX);
    const x0 = -just.hjust * w;
    const y0 = (just.vjust - 0.5) * size;
    if (a.box) {
      ctx.fillStyle = `rgba(${a.box[0]},${a.box[1]},${a.box[2]},${a.box[3] / 255})`;
      ctx.fillRect(x0 - 3, y0 - size / 2 - 2, w + 6, size + 4);
    }
    ctx.fillStyle = `rgba(${st.colorRgba[0]},${st.colorRgba[1]},${st.colorRgba[2]},${st.colorRgba[3] / 255})`;
    ctx.fillText(a.label, x0, y0);
  }
  ctx.restore();
}

// Fill and border of a highlight drawn as rectangles on the canvas: optional rounded corners (radius 5% of the
// panel's shorter side, as grid's `unit(0.05, "snpc")`) and the white fade gradient of add_highlight(gradient = TRUE).
function gradientStops(a) {
  const fill = a.fillRgba;
  const color = (c) => `rgba(${c[0]},${c[1]},${c[2]},${a.alpha * (c[3] ?? 255) / 255})`;
  const colors = [color(fill), color([255, 255, 255])];
  const n = Math.max(2, Math.round(a.gradientLength ?? 2));
  const dir = a.gradientDirection ?? "right";
  const ordered = dir === "left" || dir === "top" || dir === "tr" ? colors.slice().reverse() : colors;
  return Array.from({ length: n }, (_, i) => [i / (n - 1), ordered[i % 2]]);
}

function drawSurface(app, ctx, v, layer) {
  const a = layer.params;
  const { surface } = app.built.get(layer.id) ?? {};
  if (!surface) return;
  const radius = 0.05 * Math.min(v.w, v.h);
  const dir = a.gradientDirection ?? "right";
  const type = linetypeName(a.linetype);
  for (const [x0, x1, y0, y1] of surface.rects) {
    const sx0 = v.screenX(x0);
    const sx1 = v.screenX(x1);
    const sy0 = v.screenY(y0);
    const sy1 = v.screenY(y1);
    const x = Math.min(sx0, sx1);
    const y = Math.min(sy0, sy1);
    const w = Math.abs(sx1 - sx0);
    const h = Math.abs(sy1 - sy0);
    ctx.beginPath();
    if (surface.round && ctx.roundRect) ctx.roundRect(x, y, w, h, radius);
    else ctx.rect(x, y, w, h);
    if (a.gradient) {
      const vertical = dir === "top" || dir === "bottom";
      const g = vertical ? ctx.createLinearGradient(x + w / 2, y + h, x + w / 2, y) : ctx.createLinearGradient(x, y + h / 2, x + w, y + h / 2);
      for (const [offset, c] of gradientStops(a)) g.addColorStop(offset, c);
      ctx.fillStyle = g;
    } else {
      const [r, gr, b, al] = a.fillRgba;
      ctx.fillStyle = `rgba(${r},${gr},${b},${(al / 255) * a.alpha})`;
    }
    ctx.fill();
    if (a.borderRgba && type !== "blank") {
      const [r, gr, b, al] = a.borderRgba;
      ctx.strokeStyle = `rgba(${r},${gr},${b},${al / 255})`;
      ctx.lineWidth = (a.linewidth ?? 0.5) * LINEWIDTH_PX;
      ctx.lineJoin = "miter";
      ctx.setLineDash((LINETYPES[type] ?? []).map((d) => d * ctx.lineWidth));
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

// Dashed or dotted outlines of highlight layers, stroked with the line type's pattern in screen pixels.
function drawBorders(app, ctx, v, layer) {
  const a = layer.params;
  const dash = LINETYPES[linetypeName(a.linetype)];
  const rings = app.built.get(layer.id)?.rings;
  if (!dash || !rings?.length) return;
  const [r, g, b, al] = a.borderRgba;
  ctx.strokeStyle = `rgba(${r},${g},${b},${al / 255})`;
  ctx.lineWidth = (a.linewidth ?? 0.5) * LINEWIDTH_PX;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.setLineDash(dash.map((d) => d * ctx.lineWidth));
  ctx.beginPath();
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 2) {
      const x = v.screenX(ring[i]);
      const y = v.screenY(ring[i + 1]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

// annotation_text: a text at each target node, optionally in a box (geom_label: 0.25 line padding, 0.15 line radius).
function drawAnnotationText(app, ctx, v, full, layer) {
  const { targets } = app.built.get(layer.id) ?? {};
  if (!targets?.nodes.length) return;
  const st = app.textStyle(layer.params);
  const { scene } = app;
  const size = labelPx(st, scene.spacing(v));
  ctx.font = fontCss(st, size);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const flips = relativeFlips(scene, v);
  let drawn = 0;
  for (let i = 0; i < targets.nodes.length; i++) {
    const u = targets.nodes[i];
    const [x, y] = scene.point(u);
    const px = v.screenX(x);
    const py = v.screenY(y);
    if (!full && (px < -100 || px > v.w + 100 || py < -30 || py > v.h + 30)) continue;
    const text = targets.labels[i];
    drawStyledText(ctx, text, px, py, size, flips.fx ? 1 - st.hjust : st.hjust, flips.fy ? 1 - st.vjust : st.vjust, st, colorKey(st, u));
    if (!full && ++drawn >= MAX_LABELS) break;
  }
}

function drawLinks(app, ctx, v, layer) {
  const paths = app.built.get(layer.id)?.paths;
  const st = layer.params;
  const dash = LINETYPES[linetypeName(st.linetype)];
  if (!paths?.length || !dash) return;
  const [r, g, b, a] = st.colorRgba;
  ctx.strokeStyle = `rgba(${r},${g},${b},${(a / 255) * st.alpha})`;
  ctx.lineWidth = st.linewidth * LINEWIDTH_PX;
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";
  ctx.setLineDash(dash.map((d) => d * ctx.lineWidth));
  ctx.beginPath();
  for (const path of paths) {
    for (let i = 0; i < path.length; i += 2) {
      const x = v.screenX(path[i]);
      const y = v.screenY(path[i + 1]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawWedgeCounts(app, ctx, v) {
  ctx.font = "11px sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillStyle = app.theme?.fgcolor ?? "#3d4960";
  for (const [w, px, py] of app.scene.wedgeLabels(v, app.wedgeMode)) ctx.fillText(String(app.tree.tipCount[w]), px, py);
}

// Canvas2D part of one layer, drawn onto `ctx` (the screen overlay or a vector recorder).
export function drawLayer2d(app, layer, ctx, dpr, v, full) {
  const st = layer.params;
  framed(ctx, dpr, () => {
    switch (layer.type) {
      case "tree":
        drawWedgeCounts(app, ctx, v);
        drawAxis(app, ctx, v);
        break;
      case "clade_label":
        drawCladeText(app, ctx, dpr, v, full, layer);
        break;
      case "annotation_text":
        drawAnnotationText(app, ctx, v, full, layer);
        break;
      case "link":
        drawLinks(app, ctx, v, layer);
        break;
      case "highlight":
      case "balance_highlight":
        if (app.built.get(layer.id)?.surface) drawSurface(app, ctx, v, layer);
        else drawBorders(app, ctx, v, layer);
        break;
      case "root_edge":
        drawRootEdge(app, ctx, v, st);
        break;
      case "scale_grid":
        drawScaleGrid(app, ctx, v, layer);
        break;
      case "scale_bar":
        drawScaleBar(app, ctx, v, layer);
        break;
      case "tip_point_lines":
        drawTipPointLines(app, ctx, v, full, layer);
        break;
      case "node_labels":
        drawNodeLabels(app, ctx, v, full, st);
        break;
      case "branch_lengths":
        drawBranchLengths(app, ctx, v, full, st);
        break;
      case "tip_labels":
        drawTipLabels(app, ctx, v, full, layer);
        break;
      case "extra_heatmap":
      case "extra_tile":
      case "extra_absolute_bar":
      case "extra_relative_bar":
      case "extra_point":
      case "extra_line":
      case "extra_boxplot":
      case "extra_violin":
      case "extra_ridge":
        drawExtra2d(app, ctx, v, layer);
        break;
    }
  });
}
