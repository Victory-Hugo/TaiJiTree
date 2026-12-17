// The canvas of a figure: a page of a fixed physical size on which the panels are placed. Lengths of the page and of the
// panel boxes are millimetres, with the origin at the top left of the page; drawing works in CSS pixels (1/96 in) and
// text and lines keep their points. These are the only conversions between the units (R uses the same factors).
export const MM_PER_IN = 25.4;
export const PX_PER_MM = 96 / MM_PER_IN;
export const PT_PER_MM = 72 / MM_PER_IN;
export const mmToPx = (mm) => mm * PX_PER_MM;
export const pxToMm = (px) => px / PX_PER_MM;
// Pixels of a length in millimetres at `dpi` dots per inch (PNG export).
export const mmToDots = (mm, dpi) => Math.round((mm / MM_PER_IN) * dpi);

// Paper sizes, portrait, in millimetres.
export const PAPERS = {
  A4: [210, 297],
  A3: [297, 420],
  A2: [420, 594],
  A1: [594, 841],
  A0: [841, 1189],
  Letter: [215.9, 279.4],
  Tabloid: [279.4, 431.8],
};
export const PRESETS = [...Object.keys(PAPERS), "custom"];
export const ORIENTATIONS = ["portrait", "landscape"];
export const SIZE_RANGE = [10, 5000];

export const CANVAS_DEFAULT = { enabled: false, preset: "A4", orientation: "landscape", width: 297, height: 210, background: "#FFFFFF", margin: 10, snap: true, guides: true, layout: {} };

const clampMm = (v, [lo, hi] = SIZE_RANGE) => Math.min(hi, Math.max(lo, v));
const finite = (v) => v != null && v !== "" && Number.isFinite(Number(v));
const isHex = (c) => typeof c === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c);

// Width and height of a preset in an orientation.
export function paperSize(preset, orientation) {
  const [w, h] = PAPERS[preset] ?? PAPERS.A4;
  return orientation === "landscape" ? [h, w] : [w, h];
}

// A valid canvas from saved or entered values: a preset takes its paper size; a custom size its own width and height.
export function normalizeCanvas(c = {}) {
  const preset = PRESETS.includes(c.preset) ? c.preset : CANVAS_DEFAULT.preset;
  let orientation = ORIENTATIONS.includes(c.orientation) ? c.orientation : CANVAS_DEFAULT.orientation;
  let width;
  let height;
  if (preset === "custom") {
    width = clampMm(finite(c.width) ? Number(c.width) : CANVAS_DEFAULT.width);
    height = clampMm(finite(c.height) ? Number(c.height) : CANVAS_DEFAULT.height);
    orientation = width > height ? "landscape" : "portrait";
  } else [width, height] = paperSize(preset, orientation);
  const margin = Math.min(Math.min(width, height) / 3, Math.max(0, finite(c.margin) ? Number(c.margin) : CANVAS_DEFAULT.margin));
  const layout = {};
  for (const [id, r] of Object.entries(c.layout ?? {})) {
    if (r && ["x", "y", "w", "h"].every((k) => finite(r[k])) && r.w > 0 && r.h > 0) layout[id] = { x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) };
  }
  return {
    enabled: !!c.enabled,
    preset,
    orientation,
    width,
    height,
    background: isHex(c.background) ? c.background.toUpperCase() : CANVAS_DEFAULT.background,
    margin,
    snap: c.snap !== false,
    guides: c.guides !== false,
    layout,
  };
}

// The paper and orientation of a size (within 0.05 mm), else custom: how a size from R code or R gets its preset.
export function presetOf(width, height) {
  for (const [name, [w, h]] of Object.entries(PAPERS)) {
    if (Math.abs(w - width) < 0.05 && Math.abs(h - height) < 0.05) return { preset: name, orientation: "portrait" };
    if (Math.abs(h - width) < 0.05 && Math.abs(w - height) < 0.05) return { preset: name, orientation: "landscape" };
  }
  return { preset: "custom", orientation: width > height ? "landscape" : "portrait" };
}

// The area inside the margins.
export function contentBox(c) {
  return { x: c.margin, y: c.margin, w: Math.max(1, c.width - 2 * c.margin), h: Math.max(1, c.height - 2 * c.margin) };
}

// Panel boxes of a template for `ids` (one or two panels) inside the margins, the gap between panels equal to the margin.
export function templateLayout(c, template, ids) {
  const b = contentBox(c);
  if (ids.length < 2) return { [ids[0]]: b };
  const g = Math.min(c.margin, b.w / 4, b.h / 4);
  const share = template === "lrBig" || template === "tbBig" ? 2 / 3 : 1 / 2;
  if (template === "tb" || template === "tbBig") {
    const h0 = (b.h - g) * share;
    return { [ids[0]]: { x: b.x, y: b.y, w: b.w, h: h0 }, [ids[1]]: { x: b.x, y: b.y + h0 + g, w: b.w, h: b.h - h0 - g } };
  }
  const w0 = (b.w - g) * share;
  return { [ids[0]]: { x: b.x, y: b.y, w: w0, h: b.h }, [ids[1]]: { x: b.x + w0 + g, y: b.y, w: b.w - w0 - g, h: b.h } };
}

// The panel boxes on a first switch to the canvas: the free view's arrangement and split inside the margins.
export function initialLayout(c, ids, arrange = "horizontal", split = 0.5) {
  const out = templateLayout(c, arrange === "vertical" ? "tb" : "lr", ids);
  if (ids.length < 2) return out;
  const b = contentBox(c);
  const g = Math.min(c.margin, b.w / 4, b.h / 4);
  const [a, z] = ids;
  if (arrange === "vertical") {
    const h0 = (b.h - g) * split;
    out[a].h = h0;
    out[z] = { ...out[z], y: b.y + h0 + g, h: b.h - h0 - g };
  } else {
    const w0 = (b.w - g) * split;
    out[a].w = w0;
    out[z] = { ...out[z], x: b.x + w0 + g, w: b.w - w0 - g };
  }
  return out;
}

// Whether a box leaves the page (beyond a rounding tolerance).
export const outsidePage = (c, r, eps = 1e-6) => r.x < -eps || r.y < -eps || r.x + r.w > c.width + eps || r.y + r.h > c.height + eps;

// Fit to canvas (on request only): every box is moved, and if needed shrunk, into the page; boxes inside stay.
export function fitToPage(c, layout) {
  const out = {};
  for (const [id, r] of Object.entries(layout)) {
    const w = Math.min(r.w, c.width);
    const h = Math.min(r.h, c.height);
    out[id] = { x: Math.min(c.width - w, Math.max(0, r.x)), y: Math.min(c.height - h, Math.max(0, r.y)), w, h };
  }
  return out;
}

// Snapping while a box is moved (`mode` "move") or one of its edges dragged (mode names the edges: "e", "nw", ...):
// edges and centres of the box go to the page edges, margins and centre, to the edges and centres of the other boxes,
// and to the margin's distance from another box, when they are within `tol` millimetres. Returns the snapped box and
// the guides to show ({ axis: "x" | "y", at }).
export function snapBox(c, r, others, mode, tol) {
  const xs = [0, c.margin, c.width / 2, c.width - c.margin, c.width];
  const ys = [0, c.margin, c.height / 2, c.height - c.margin, c.height];
  for (const o of others) {
    xs.push(o.x, o.x + o.w / 2, o.x + o.w, o.x - c.margin, o.x + o.w + c.margin);
    ys.push(o.y, o.y + o.h / 2, o.y + o.h, o.y - c.margin, o.y + o.h + c.margin);
  }
  const best = (values, targets) => {
    let hit = null;
    for (const [i, v] of values.entries()) {
      for (const t of targets) {
        const d = t - v;
        if (Math.abs(d) <= tol && (!hit || Math.abs(d) < Math.abs(hit.d))) hit = { i, d, at: t };
      }
    }
    return hit;
  };
  const out = { ...r };
  const guides = [];
  const axis = (key, size, lines, edges, dir) => {
    if (mode === "move") {
      const hit = best([out[key], out[key] + out[size] / 2, out[key] + out[size]], lines);
      if (hit) {
        out[key] += hit.d;
        guides.push({ axis: dir, at: hit.at });
      }
      return;
    }
    if (mode.includes(edges[0])) {
      const hit = best([out[key]], lines);
      if (hit && out[size] - hit.d > 1) {
        out[key] += hit.d;
        out[size] -= hit.d;
        guides.push({ axis: dir, at: hit.at });
      }
    } else if (mode.includes(edges[1])) {
      const hit = best([out[key] + out[size]], lines);
      if (hit && out[size] + hit.d > 1) {
        out[size] += hit.d;
        guides.push({ axis: dir, at: hit.at });
      }
    }
  };
  axis("x", "w", xs, ["w", "e"], "x");
  axis("y", "h", ys, ["n", "s"], "y");
  return { box: out, guides };
}

// A box moved by (dx, dy) millimetres, or resized from the handle `mode`; never smaller than `min` millimetres.
export function dragBox(r, mode, dx, dy, min = 5) {
  if (mode === "move") return { ...r, x: r.x + dx, y: r.y + dy };
  let { x, y, w, h } = r;
  if (mode.includes("w")) {
    const nx = Math.min(x + w - min, x + dx);
    w += x - nx;
    x = nx;
  }
  if (mode.includes("e")) w = Math.max(min, w + dx);
  if (mode.includes("n")) {
    const ny = Math.min(y + h - min, y + dy);
    h += y - ny;
    y = ny;
  }
  if (mode.includes("s")) h = Math.max(min, h + dy);
  return { x, y, w, h };
}

// Viewport scale that shows the whole page in a W x H area with `pad` pixels around it (1 = 100%: one CSS pixel per
// CSS pixel of the page, not a calibrated physical size).
export function fitZoom(c, W, H, pad = 24) {
  return Math.max(0.05, Math.min((W - 2 * pad) / mmToPx(c.width), (H - 2 * pad) / mmToPx(c.height)));
}
export const ZOOM_RANGE = [0.05, 8];
export const clampZoom = (z) => Math.min(ZOOM_RANGE[1], Math.max(ZOOM_RANGE[0], z));
