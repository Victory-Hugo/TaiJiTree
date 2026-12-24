import { fontCss } from "./fonts.js";
export const LEGEND_POSITIONS = ["right", "left", "bottom", "top", "none"];

const TITLE_PX = 11;
const MM_PX = 96 / 25.4;
const PT_PX = 96 / 72;
const TEXT_PX = 10;
const KEY = 11;
const GAP = 5;
const BAR_LEN = 90;
const BAR_W = 12;
const PAD = 8;


// A categorical legend of more categories than this starts hidden.
export const LEGEND_AUTO_MAX = 50;

// Fields whose categorical legend has more than LEGEND_AUTO_MAX keys.
export function crowdedFields(all) {
  return [...new Set(all.filter((lg) => lg.kind === "discrete" && lg.items?.length > LEGEND_AUTO_MAX).map((lg) => lg.field))];
}

// Marks each legend `hidden`: switched off by hand (`hidden`), else switched on by hand (`shown`), else hidden when its
// field is crowded (`auto` tells that case apart). Legends of the same field are shown or hidden together.
export function markHidden(all, { hidden = [], shown = [] } = {}) {
  const crowded = crowdedFields(all);
  return all.map((lg) => {
    const auto = !hidden.includes(lg.field) && !shown.includes(lg.field) && crowded.includes(lg.field);
    return { ...lg, hidden: auto || hidden.includes(lg.field), auto };
  });
}

// Lists after switching the legend of `field` on or off by hand.
export function toggleLegend({ hidden = [], shown = [] }, field, on) {
  const h = hidden.filter((f) => f !== field);
  const s = shown.filter((f) => f !== field);
  return on ? { hidden: h, shown: [...s, field] } : { hidden: [...h, field], shown: s };
}

// Legends of the same data and title that draw the same keys become one; it serves the targets (`keys`) of all.
export function dedupeLegends(all) {
  const out = [];
  const byKey = new Map();
  for (const lg of all) {
    const key = JSON.stringify([lg.title, lg.field, lg.data ?? null, lg.kind, lg.glyph, lg.shape, lg.lo, lg.hi, lg.ramp, lg.items]);
    const at = byKey.get(key);
    if (at === undefined) {
      byKey.set(key, out.push(lg) - 1);
      continue;
    }
    const kept = out[at];
    if (lg.keys?.length) out[at] = { ...kept, keys: [...(kept.keys ?? []), ...lg.keys] };
  }
  return out;
}

// All legends of the figure in display order: the order set in `legend.order` first (by field), the rest in the order
// they were generated; `hidden` marks the legends not drawn (markHidden()).
export function arrangeLegends(all, { order = [], hidden = [], shown = [] } = {}) {
  const rank = (lg) => {
    const k = order.indexOf(lg.field);
    return k < 0 ? order.length : k;
  };
  return markHidden(
    all
      .map((lg, i) => ({ lg, i }))
      .sort((a, b) => rank(a.lg) - rank(b.lg) || a.i - b.i)
      .map(({ lg }) => lg),
    { hidden, shown }
  );
}

export const fmtNum = (x) => String(Number(x.toPrecision(3)));

// Keys of point shapes (map layers), inside the key box of half-size r.
const SHAPE_KEYS = {
  triangle: (x, y, r) => [x, y - r, x + r, y + r * 0.8, x - r, y + r * 0.8],
  triangle_down: (x, y, r) => [x, y + r, x + r, y - r * 0.8, x - r, y - r * 0.8],
  diamond: (x, y, r) => [x, y - r, x + r, y, x, y + r, x - r, y],
};

function ticks(lo, hi) {
  return lo === hi ? [lo] : [lo, (lo + hi) / 2, hi];
}

// Returns {rects, texts} in CSS pixels; measure(text, px) gives the text width.
// The title font follows adjust_legend_title(fontsize, face, color): face "plain" / "italic" / "bold" / "bold.italic".
function titleFont(style) {
  const face = style?.face ?? "bold";
  return { size: style?.fontsize ? style.fontsize * PT_PX : TITLE_PX, bold: face.startsWith("bold"), italic: face.endsWith("italic"), color: style?.color ?? null };
}

// A title wider than `maxW` broken at spaces into lines that fit (a word longer than `maxW` keeps its own line).
function titleLines(head, maxW, measure, tf) {
  if (!(maxW > 0) || measure(head, tf.size, tf) <= maxW || !/\s/.test(head)) return [head];
  const lines = [];
  for (const word of head.split(/\s+/).filter(Boolean)) {
    const next = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && measure(next, tf.size, tf) <= maxW) lines[lines.length - 1] = next;
    else lines.push(word);
  }
  return lines;
}

function blockOf(lg, vertical, measure, style, textPx = TEXT_PX, key = KEY, ncol = null, maxW = 0) {
  const rects = [];
  const texts = [];
  const tf = titleFont(style);
  const lines = titleLines(lg.title, maxW, measure, tf);
  lines.forEach((s, i) => texts.push({ x: 0, y: tf.size / 2 + i * tf.size, s, size: tf.size, bold: tf.bold, italic: tf.italic, color: tf.color }));
  let w = Math.max(...lines.map((s) => measure(s, tf.size, tf)));
  let h = lines.length * tf.size + GAP;
  if (lg.kind === "size") {
    const circles = [];
    const big = Math.max(key, textPx, ...lg.items.map((it) => it.px));
    for (const it of lg.items) {
      const tw = measure(it.label, textPx);
      const row = Math.max(key, textPx, it.px);
      if (vertical) {
        circles.push({ x: big / 2, y: h + row / 2, r: it.px / 2, rgba: it.rgba });
        texts.push({ x: big + GAP, y: h + row / 2, s: it.label, size: textPx });
        w = Math.max(w, big + GAP + tw);
        h += row + 2;
      } else {
        const x = circles.length ? circles.at(-1).next : 0;
        circles.push({ x: x + it.px / 2, y: h + big / 2, r: it.px / 2, rgba: it.rgba, next: x + it.px + GAP + tw + 10 });
        texts.push({ x: x + it.px + GAP, y: h + big / 2, s: it.label, size: textPx });
        w = Math.max(w, x + it.px + GAP + tw);
      }
    }
    if (!vertical) h += big;
    return { rects, texts, circles, w, h };
  }
  if (lg.kind === "discrete") {
    // Items in a grid of `ncol` columns (one column when vertical, one row when horizontal by default), filled by
    // column when vertical and by row when horizontal.
    const items = lg.items;
    const n = items.length;
    const cols = ncol ? Math.max(1, Math.min(n, ncol)) : vertical ? 1 : n;
    const nrow = Math.ceil(n / cols);
    const cell = (i) => (vertical ? [Math.floor(i / nrow), i % nrow] : [i % cols, Math.floor(i / cols)]);
    const widths = new Array(cols).fill(0);
    const tws = items.map((it) => measure(it.label, textPx));
    items.forEach((it, i) => (widths[cell(i)[0]] = Math.max(widths[cell(i)[0]], key + GAP + tws[i])));
    const xs = widths.map((_, c) => widths.slice(0, c).reduce((a, b) => a + b + 10, 0));
    // A row is as tall as its key or its text, whichever is taller.
    const rowH = Math.max(key, textPx);
    items.forEach((it, i) => {
      const [c, r] = cell(i);
      const y = h + r * (rowH + 2);
      rects.push({ x: xs[c], y: y + (rowH - key) / 2, w: key, h: key, rgba: it.rgba, glyph: it.glyph ?? lg.glyph, stroke: lg.stroke });
      texts.push({ x: xs[c] + key + GAP, y: y + rowH / 2, s: it.label, size: textPx });
    });
    w = Math.max(w, xs[cols - 1] + widths[cols - 1] + (vertical || ncol ? 0 : 10));
    h += nrow * (rowH + 2) - (vertical ? 0 : 2);
    return { rects, texts, w, h };
  }
  const steps = lg.ramp.length;
  const marks = ticks(lg.lo, lg.hi);
  const barW = key === KEY ? BAR_W : key;
  if (vertical) {
    const cell = BAR_LEN / steps;
    for (let i = 0; i < steps; i++) rects.push({ x: 0, y: h + (steps - 1 - i) * cell, w: barW, h: cell + 0.6, rgba: lg.ramp[i] });
    marks.forEach((m, i) => {
      const f = marks.length === 1 ? 0.5 : i / (marks.length - 1);
      const s = fmtNum(m);
      texts.push({ x: barW + GAP, y: h + BAR_LEN * (1 - f), s, size: textPx });
      w = Math.max(w, barW + GAP + measure(s, textPx));
    });
    h += BAR_LEN;
  } else {
    const cell = BAR_LEN / steps;
    for (let i = 0; i < steps; i++) rects.push({ x: i * cell, y: h, w: cell + 0.6, h: barW, rgba: lg.ramp[i] });
    marks.forEach((m, i) => {
      const f = marks.length === 1 ? 0.5 : i / (marks.length - 1);
      const s = fmtNum(m);
      texts.push({ x: BAR_LEN * f, y: h + barW + GAP + textPx / 2, s, size: textPx, anchor: i === 0 ? "left" : i === marks.length - 1 ? "right" : "center" });
    });
    w = Math.max(w, BAR_LEN);
    h += barW + GAP + textPx;
  }
  return { rects, texts, w, h };
}

// Inside corners of the plotting area, besides the sides (`right`, `left`, `bottom`, `top`).
export const LEGEND_CORNERS = ["topright", "topleft", "bottomright", "bottomleft"];

// `direction` ("vertical" / "horizontal") overrides the direction implied by the position; `ncol` arranges the items of
// each categorical legend in that many columns; `keySize` (points) sizes the keys.
export function layoutLegends(all, { position = "right", hjust = 0, vjust = 0, titleStyle = null, textSize = null, spacing = null, relative = null, scroll = null, direction = null, ncol = null, keySize = null }, W, H, measure, outside = false, bounds = null) {
  const legends = all.filter((lg) => !lg.hidden);
  if (!legends.length || position === "none") return null;
  const textPx = textSize ? textSize * PT_PX : TEXT_PX;
  const gap = spacing != null ? spacing * PT_PX : 12;
  const key = keySize ? keySize * PT_PX : KEY;
  const corner = LEGEND_CORNERS.includes(position);
  const vertical = direction ? direction === "vertical" : position === "left" || position === "right" || corner;
  // Above or below the plot a legend wider than the plot wraps its items into as few rows as fit (as R's
  // fit_legend_rows()), then its title onto more lines.
  const room = Math.max(1, W - 2 * PAD);
  const blocks = legends.flatMap((lg) => {
    if (!vertical && !ncol) {
      let b = blockOf(lg, false, measure, titleStyle, textPx, key);
      for (let cols = lg.kind === "discrete" ? lg.items.length - 1 : 0; b.w > room && cols >= 1; cols--) b = blockOf(lg, false, measure, titleStyle, textPx, key, cols);
      if (b.w > room) b = blockOf(lg, false, measure, titleStyle, textPx, key, lg.kind === "discrete" ? 1 : null, room);
      return [b];
    }
    if (!vertical || lg.kind !== "discrete" || ncol) return [blockOf(lg, vertical, measure, titleStyle, textPx, key, ncol)];
    const rows = Math.max(1, Math.floor((H - 2 * PAD - titleFont(titleStyle).size - GAP) / (Math.max(key, textPx) + 2)));
    if (lg.items.length <= rows) return [blockOf(lg, vertical, measure, titleStyle, textPx, key)];
    const out = [];
    for (let i = 0; i < lg.items.length; i += rows) {
      out.push(blockOf({ ...lg, title: `${lg.title} (${Math.floor(i / rows) + 1})`, items: lg.items.slice(i, i + rows) }, vertical, measure, titleStyle, textPx, key));
    }
    return out;
  });
  let bx = 0, by = 0, band = 0;
  const total = { w: 0, h: 0 };
  for (const b of blocks) {
    if (vertical && by > 0 && by + b.h > Math.max(1, H - 2 * PAD)) {
      bx += band + 2 * gap; by = 0; band = 0;
    } else if (!vertical && bx > 0 && bx + b.w > Math.max(1, W - 2 * PAD)) {
      by += band + gap; bx = 0; band = 0;
    }
    b.x = bx; b.y = by;
    total.w = Math.max(total.w, bx + b.w);
    total.h = Math.max(total.h, by + b.h);
    if (vertical) { by += b.h + gap; band = Math.max(band, b.w); }
    else { bx += b.w + 2 * gap; band = Math.max(band, b.h); }
  }
  let ox = PAD;
  let oy = PAD;
  const boxW = total.w + PAD * 2;
  const boxH = total.h + PAD * 2;
  if (position === "right") ox = outside ? W : W - boxW;
  if (position === "left" && outside) ox = -boxW;
  if (position === "bottom") oy = outside ? H : H - boxH;
  if (position === "top" && outside) oy = -boxH;
  if (position === "top" || position === "bottom") ox = (W - total.w) / 2;
  if (position === "left" || position === "right") oy = outside ? (H - boxH) / 2 : PAD;
  if (corner) {
    ox = position.endsWith("right") ? W - boxW : 0;
    oy = position.startsWith("bottom") ? H - boxH : 0;
  }
  // adjust_legend_position(hjust, vjust): the whole box moves right / up by this many millimetres.
  if (outside && bounds) {
    if (position === "right") ox = bounds[2] + PAD;
    if (position === "left") ox = bounds[0] - boxW - PAD;
    if (position === "bottom") oy = bounds[3] + PAD;
    if (position === "top") oy = bounds[1] - boxH - PAD;
    if (vertical) oy = (bounds[1] + bounds[3] - boxH) / 2;
    else ox = (bounds[0] + bounds[2] - boxW) / 2;
  }
  ox += hjust * MM_PX + (relative?.[0] ?? 0) * W;
  oy -= vjust * MM_PX + (relative?.[1] ?? 0) * H;
  let clamp = [0, 0];
  // On screen the box stays inside the canvas; with `scroll` (the interactive view) a box larger than the canvas is
  // cut to it and its content scrolls.
  let shownW = boxW;
  let shownH = boxH;
  const overflow = [0, 0];
  const offset = [0, 0];
  if (!outside) {
    if (scroll) {
      overflow[0] = Math.max(0, shownW - W);
      overflow[1] = Math.max(0, shownH - H);
      offset[0] = Math.min(overflow[0], Math.max(0, scroll[0]));
      offset[1] = Math.min(overflow[1], Math.max(0, scroll[1]));
      shownW -= overflow[0];
      shownH -= overflow[1];
    }
    const x = Math.max(0, Math.min(W - shownW, ox));
    const y = Math.max(0, Math.min(H - shownH, oy));
    clamp = [x - ox, y - oy];
    ox = x;
    oy = y;
  }
  const rects = [];
  const texts = [];
  const circles = [];
  for (const b of blocks) {
    const cx = ox + PAD + b.x - offset[0];
    const cy = oy + PAD + b.y - offset[1];
    for (const r of b.rects) rects.push({ ...r, x: r.x + cx, y: r.y + cy });
    for (const t of b.texts) texts.push({ ...t, x: t.x + cx, y: t.y + cy });
    for (const c of b.circles ?? []) circles.push({ ...c, x: c.x + cx, y: c.y + cy });

  }
  return { rects, texts, circles, box: { x: ox, y: oy, w: shownW, h: shownH }, overflow, clamp };
}

// opts.scale enlarges the whole legend (sizes, spacing and offsets) for figures drawn larger than the screen view.
export function drawLegends(ctx, dpr, legends, opts, W, H, outside = false, bounds = null) {
  if (!legends?.length) return;
  const k = opts.scale > 0 ? opts.scale : 1;
  const lay = layoutLegends(legends, opts, W / k, H / k, (s, px, f) => {
    ctx.font = fontCss({ family: opts.family, bold: f?.bold, italic: f?.italic }, px);
    return ctx.measureText(s).width;
  }, outside, bounds && bounds.map((v) => v / k));
  if (!lay) return;
  ctx.save();
  ctx.setTransform(dpr * k, 0, 0, dpr * k, (opts.translate?.[0] ?? 0) * dpr, (opts.translate?.[1] ?? 0) * dpr);
  ctx.fillStyle = opts.background ?? "rgba(255,255,255,0.85)";
  ctx.fillRect(lay.box.x, lay.box.y, lay.box.w, lay.box.h);
  if (lay.overflow.some((v) => v > 0)) {
    ctx.beginPath();
    ctx.rect(lay.box.x, lay.box.y, lay.box.w, lay.box.h);
    ctx.clip();
  }
  for (const r of lay.rects) {
    ctx.fillStyle = `rgba(${r.rgba[0]},${r.rgba[1]},${r.rgba[2]},${(r.rgba[3] ?? 255) / 255})`;
    const pts = SHAPE_KEYS[r.glyph]?.(r.x + r.w / 2, r.y + r.h / 2, r.w / 2);
    if (pts) {
      ctx.beginPath();
      for (let k = 0; k < pts.length; k += 2) (k ? ctx.lineTo(pts[k], pts[k + 1]) : ctx.moveTo(pts[k], pts[k + 1]));
      ctx.closePath();
      ctx.fill();
      continue;
    }
    if (r.glyph === "circle") {
      ctx.beginPath();
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * 2 * Math.PI;
        const x = r.x + r.w / 2 + (r.w / 2) * Math.cos(a);
        const y = r.y + r.h / 2 + (r.h / 2) * Math.sin(a);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      continue;
    }
    ctx.fillRect(r.x, r.y, r.w, r.h);
    if (r.glyph === "violin") {
      ctx.strokeStyle = r.stroke ?? opts.foreground ?? "#1c2433";
      ctx.lineWidth = 1;
      ctx.beginPath();
      const cx = r.x + r.w / 2;
      const half = r.w * 0.4;
      for (let i = 0; i <= 12; i++) {
        const u = i / 12;
        const y = r.y + r.h * 0.1 + r.h * 0.8 * u;
        const w = half * (0.35 + 0.65 * Math.sin(Math.PI * u));
        if (i === 0) ctx.moveTo(cx - w, y);
        else ctx.lineTo(cx - w, y);
      }
      for (let i = 12; i >= 0; i--) {
        const u = i / 12;
        ctx.lineTo(cx + half * (0.35 + 0.65 * Math.sin(Math.PI * u)), r.y + r.h * 0.1 + r.h * 0.8 * u);
      }
      ctx.closePath();
      ctx.stroke();
    }
    if (r.glyph === "boxplot") {
      ctx.strokeStyle = r.stroke ?? opts.foreground ?? "#1c2433";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.rect(r.x, r.y + r.h * 0.25, r.w, r.h * 0.5);
      ctx.moveTo(r.x, r.y + r.h / 2);
      ctx.lineTo(r.x + r.w, r.y + r.h / 2);
      ctx.moveTo(r.x + r.w / 2, r.y);
      ctx.lineTo(r.x + r.w / 2, r.y + r.h);
      ctx.stroke();
    }
  }
  for (const c of lay.circles) {
    ctx.fillStyle = c.rgba ? `rgba(${c.rgba[0]},${c.rgba[1]},${c.rgba[2]},${(c.rgba[3] ?? 255) / 255})` : (opts.foreground ?? "#1c2433");
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * 2 * Math.PI;
      if (i === 0) ctx.moveTo(c.x + c.r, c.y);
      else ctx.lineTo(c.x + c.r * Math.cos(a), c.y + c.r * Math.sin(a));
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.textBaseline = "middle";
  for (const t of lay.texts) {
    ctx.fillStyle = t.color ?? opts.foreground ?? "#1c2433";
    ctx.font = fontCss({ family: opts.family, bold: t.bold, italic: t.italic }, t.size);
    ctx.textAlign = t.anchor ?? "left";
    ctx.fillText(t.s, t.x, t.y);
  }
  ctx.restore();
}
