import { phiOfRow } from "./radial.js";
import { linetypeName } from "./linetypes.js";

const TAU = 2 * Math.PI;
const POLAR = ["fan", "circular", "radial", "inward_circular"];
export const UNROOTED = ["ape"];

export const BALANCE_DEFAULTS = { shape: "auto", fill: "steelblue", fillRgba: [70, 130, 180, 255], border: "white", borderRgba: [255, 255, 255, 255], linewidth: 0.5, alpha: 0.5, extend: 0, extendto: null, expand: 0, linetype: "solid" };
export const HIGHLIGHT_DEFAULTS = { gradient: false, gradientDirection: "right", gradientLength: 2, shape: "auto", fill: "steelblue", fillRgba: [70, 130, 180, 255], border: null, borderRgba: null, linewidth: 0.5, alpha: 0.5, extend: 0, extendto: null, expand: 0, linetype: "solid" };
export const LABEL_DEFAULTS = { family: null, bold: null, italic: null, linewidth: 0.5, hjust: null, vjust: null, color: "black", colorRgba: [0, 0, 0, 255], barColor: null, barRgba: null, barOffset: 0, labelOffset: 0, extend: 0, align: false, angle: 0, fontsize: "auto", box: false, boxFill: "white", boxRgba: [255, 255, 255, 255] };

function medianStep(u) {
  for (let i = 1; i < u.length; i++) {
    if (u[i] < u[i - 1]) {
      u.sort();
      break;
    }
  }
  const d = new Float64Array(u.length);
  let k = 0;
  for (let i = 1; i < u.length; i++) if (u[i] !== u[i - 1]) d[k++] = u[i] - u[i - 1];
  if (!k) return NaN;
  const s = d.subarray(0, k).sort();
  const m = k >> 1;
  return k % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function visibleIn(tree, lay, v, fn) {
  const { n, tipLo, tipCount, intEnd } = tree;
  for (let t = tipLo[v], e = tipLo[v] + tipCount[v]; t < e; t++) if (!lay.hidden[t]) fn(t);
  if (v >= n) for (let u = v; u < intEnd[v]; u++) if (!lay.hidden[u]) fn(u);
}

function frame(scene, tree, lay) {
  if (scene.annoFrame) return scene.annoFrame;
  const { N, n } = tree;
  const c = scene.coords;
  const f = { depth: [Infinity, -Infinity], row: [Infinity, -Infinity], wx: [Infinity, -Infinity], wy: [Infinity, -Infinity], tipDepth: -Infinity, tips: 0 };
  const grow = (r, v) => {
    if (v < r[0]) r[0] = v;
    if (v > r[1]) r[1] = v;
  };
  for (let v = 0; v < N; v++) {
    if (lay.hidden[v]) continue;
    grow(f.depth, tree.x[v]);
    grow(f.row, lay.y[v]);
    grow(f.wx, c.x[v]);
    grow(f.wy, c.y[v]);
    if (v < n) {
      f.tips++;
      if (tree.x[v] > f.tipDepth) f.tipDepth = tree.x[v];
    }
  }
  const steps = {};
  f.step = (key) => {
    if (key in steps) return steps[key];
    if (key === "row") return (steps[key] = 1);
    const src = key === "depth" ? tree.x : c.phi;
    const out = new Float64Array(n);
    let k = 0;
    for (let v = 0; v < n; v++) if (!lay.hidden[v]) out[k++] = key === "phi" ? -src[v] : src[v];
    return (steps[key] = medianStep(out.subarray(0, k)));
  };
  return (scene.annoFrame = f);
}

const span = (r) => r[1] - r[0];
const padOf = (s, frac, fallback) => (s > 0 ? s * frac : fallback);
const project = (scene, r) => (scene.name === "inward_circular" ? scene.rin - r : r);

function rectPolygon(x0, x1, y0, y1) {
  return { fill: new Float32Array([x0, y0, x1, y0, x1, y1, x0, y0, x1, y1, x0, y1]), outline: [x0, y0, x1, y0, x1, y1, x0, y1], rect: [x0, x1, y0, y1] };
}

function fanPolygon(cx, cy, ring) {
  const m = ring.length / 2;
  const fill = new Float32Array(m * 6);
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    fill.set([cx, cy, ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]], i * 6);
  }
  return { fill, outline: ring };
}

function sectorPolygon(p0, p1, inner, outer) {
  const k = Math.max(24, Math.ceil((Math.abs(p1 - p0) / TAU) * 180));
  const fill = new Float32Array((k - 1) * 12);
  const outerPts = [];
  const innerPts = [];
  for (let i = 0; i < k; i++) {
    const a = p0 + ((p1 - p0) * i) / (k - 1);
    outerPts.push(outer * Math.cos(a), outer * Math.sin(a));
    innerPts.push(inner * Math.cos(a), inner * Math.sin(a));
  }
  for (let i = 0; i < k - 1; i++) {
    const [ox0, oy0, ox1, oy1] = outerPts.slice(i * 2, i * 2 + 4);
    const [ix0, iy0, ix1, iy1] = innerPts.slice(i * 2, i * 2 + 4);
    fill.set([ox0, oy0, ox1, oy1, ix1, iy1, ox0, oy0, ix1, iy1, ix0, iy0], i * 12);
  }
  const outline = outerPts.slice();
  for (let i = k - 1; i >= 0; i--) outline.push(innerPts[i * 2], innerPts[i * 2 + 1]);
  return { fill, outline };
}

function closedEdges(pts) {
  const m = pts.length / 2;
  const out = new Float32Array(m * 4);
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    out.set([pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1]], i * 4);
  }
  return out;
}

export function resolveVisible(tree, lay, v) {
  if (!lay.hidden[v]) return { v, collapsed: v >= tree.n && lay.collapsed[v] === 1 };
  let u = v;
  while (lay.hidden[u]) u = tree.parent[u];
  return { v: u, collapsed: true };
}

export function highlightShape(scene, spec) {
  if (spec.shape === "encircle" || (spec.shape === "auto" && UNROOTED.includes(scene.name))) return "encircle";
  return POLAR.includes(scene.name) ? "sector" : "rect";
}

function cladePoints(tree, lay, scene, v) {
  const c = scene.coords;
  const pts = [];
  visibleIn(tree, lay, v, (u) => pts.push(c.x[u], c.y[u]));
  return pts;
}

function outsidePoints(tree, lay, scene, v) {
  const c = scene.coords;
  const skip = new Set();
  for (let u = v; u >= 0; u = tree.parent[u]) skip.add(u);
  const out = [];
  for (let u = 0; u < tree.N; u++) {
    if (lay.hidden[u] || skip.has(u)) continue;
    const member = u < tree.n ? u >= tree.tipLo[v] && u < tree.tipLo[v] + tree.tipCount[v] : u > v && u < tree.intEnd[v];
    if (!member) out.push(c.x[u], c.y[u]);
  }
  return out;
}

function hitsAny(ring, pts) {
  const m = ring.length / 2;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < m; i++) {
    x0 = Math.min(x0, ring[i * 2]);
    x1 = Math.max(x1, ring[i * 2]);
    y0 = Math.min(y0, ring[i * 2 + 1]);
    y1 = Math.max(y1, ring[i * 2 + 1]);
  }
  for (let k = 0; k < pts.length; k += 2) {
    const px = pts[k];
    const py = pts[k + 1];
    if (px < x0 || px > x1 || py < y0 || py > y1) continue;
    let inside = true;
    for (let i = 0; i < m && inside; i++) {
      const j = (i + 1) % m;
      inside = (ring[j * 2] - ring[i * 2]) * (py - ring[i * 2 + 1]) - (ring[j * 2 + 1] - ring[i * 2 + 1]) * (px - ring[i * 2]) >= 0;
    }
    if (inside) return true;
  }
  return false;
}

// Convex hull of discs of the given radius around the points, counter-clockwise from the lowest-x vertex.
function hullRing(pts, radius) {
  const all = [];
  for (let i = 0; i < pts.length; i += 2) {
    for (let k = 0; k < 16; k++) {
      const a = (TAU * k) / 16;
      all.push([pts[i] + radius * Math.cos(a), pts[i + 1] + radius * Math.sin(a)]);
    }
  }
  all.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 1e-12) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  const hull = [...half(all), ...half(all.slice().reverse())];
  return Float64Array.from(hull.flat());
}

function cladeExtent(tree, lay, scene, v) {
  const c = scene.coords;
  const e = { depth: -Infinity, row: [Infinity, -Infinity], wx: [Infinity, -Infinity], wy: [Infinity, -Infinity], tipPhi: [Infinity, -Infinity], phi: [Infinity, -Infinity] };
  visibleIn(tree, lay, v, (u) => {
    // A collapsed clade occupies its allocated rows and reaches its deepest tip, not just its apex.
    const wedge = u >= tree.n && lay.collapsed[u] === 1;
    const reach = wedge ? tree.maxX[u] : tree.x[u];
    if (reach > e.depth) e.depth = reach;
    e.row[0] = Math.min(e.row[0], wedge ? lay.start[u] : lay.y[u]);
    e.row[1] = Math.max(e.row[1], wedge ? lay.start[u] + lay.alloc[u] - 1 : lay.y[u]);
    e.wx[0] = Math.min(e.wx[0], c.x[u]);
    e.wx[1] = Math.max(e.wx[1], c.x[u]);
    e.wy[0] = Math.min(e.wy[0], c.y[u]);
    e.wy[1] = Math.max(e.wy[1], c.y[u]);
    if (c.phi) {
      const r = u < tree.n ? e.tipPhi : e.phi;
      r[0] = Math.min(r[0], c.phi[u]);
      r[1] = Math.max(r[1], c.phi[u]);
    }
  });
  return e;
}

export function highlightPolygon(scene, tree, lay, spec, mode) {
  const { v, collapsed } = resolveVisible(tree, lay, spec.node);
  if (collapsed) {
    const tri = scene.wedgePolygon(v, mode);
    return tri && { fill: tri, outline: Array.from(tri) };
  }
  const f = frame(scene, tree, lay);
  const e = cladeExtent(tree, lay, scene, v);
  const half = tree.branch[v] / 2 || 0;
  const shape = highlightShape(scene, spec);

  if (shape === "encircle") {
    const base = (Math.max(span(f.wx), span(f.wy)) * Math.min(0.03, 0.02 / Math.sqrt(f.tips))) || 0.1;
    const pts = cladePoints(tree, lay, scene, v);
    const others = outsidePoints(tree, lay, scene, v);
    let pad = base;
    for (let i = 0; i < 6 && pad > 0 && hitsAny(hullRing(pts, pad), others); i++) pad = i === 4 ? 0 : pad / 2;
    const ring = hullRing(pts, pad + spec.expand);
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < ring.length; i += 2) {
      cx += ring[i];
      cy += ring[i + 1];
    }
    return fanPolygon((cx * 2) / ring.length, (cy * 2) / ring.length, ring);
  }

  if (shape === "sector") {
    const step = f.step("phi");
    const pad = Number.isFinite(step) && step > 0 ? step / 2 : 0.05;
    const phis = e.tipPhi[0] <= e.tipPhi[1] ? e.tipPhi : e.phi;
    const rPad = padOf(span(f.depth), 0.02, 0.05);
    const r0 = Math.max(0, tree.x[v] - half);
    const r1 = spec.extendto ?? e.depth + rPad + spec.extend;
    const a = project(scene, r0);
    const b = project(scene, Math.max(r0, r1));
    return sectorPolygon(phis[1] + pad, phis[0] - pad, Math.max(0, Math.min(a, b) - (spec.expand ?? 0)), Math.max(a, b) + (spec.expand ?? 0));
  }

  if (UNROOTED.includes(scene.name)) {
    const padX = padOf(span(f.wx), 0.02, 0.05);
    const tipY = [];
    for (let u = 0; u < tree.n; u++) if (!lay.hidden[u]) tipY.push(scene.coords.y[u]);
    const step = medianOf(tipY);
    const padY = Number.isFinite(step) && step > 0 ? step / 2 : padOf(span(f.wy), 0.05, 0.5);
    const x0 = e.wx[0] - padX;
    const x1 = Math.max(x0, spec.extendto ?? e.wx[1] + padX + spec.extend);
    return rectPolygon(x0 - spec.expand, x1 + spec.expand, e.wy[0] - padY - spec.expand, e.wy[1] + padY + spec.expand);
  }

  if (scene.swap) {
    const step = f.step("row");
    const padX = Number.isFinite(step) && step > 0 ? step / 2 : padOf(span(f.row), 0.05, 0.5);
    const x1 = spec.extendto != null ? spec.extendto - 1 : e.row[1] + padX + spec.extend;
    return rectPolygon(e.row[0] - padX - spec.expand, Math.max(e.row[0] - padX, x1) + spec.expand, tree.x[v] - half - spec.expand, e.depth + spec.expand);
  }
  const step = f.step("row");
  const padY = Number.isFinite(step) && step > 0 ? step / 2 : padOf(span(f.row), 0.05, 0.5);
  const x1 = spec.extendto ?? e.depth + spec.extend;
  return rectPolygon(tree.x[v] - half - spec.expand, Math.max(tree.x[v] - half, x1) + spec.expand, e.row[0] - padY - spec.expand, e.row[1] + padY + spec.expand);
}

function childrenOf(tree, v) {
  const out = [];
  for (let c = tree.firstChild[v]; c >= 0; c = tree.nextSibling[c]) out.push(c);
  return out;
}

const medianOf = (values) => {
  const u = Array.from(new Set(values)).sort((a, b) => a - b);
  return medianStep(Float64Array.from(u));
};

// Balance highlight of a binary node (add_balance_highlight): the two child clades share the outer edge of the
// node's clade. Rectangles follow R's formulas in R's own coordinates (the tip axis of the dendrogram layout is x
// there), mapped back to world coordinates; sectors take their radii from the node and their angles from each child;
// the unrooted layout encircles each child.
export function balancePolygons(scene, tree, lay, spec, mode) {
  const v = spec.node;
  if (v < tree.n || lay.hidden[v] || lay.collapsed[v]) return null;
  const kids = childrenOf(tree, v);
  if (kids.length !== 2 || kids.some((c) => lay.hidden[c])) return null;
  if (UNROOTED.includes(scene.name)) {
    const out = kids.map((c) => highlightPolygon(scene, tree, lay, { ...HIGHLIGHT_DEFAULTS, node: c, shape: "encircle", expand: spec.expand ?? 0 }, mode));
    return out.every(Boolean) ? out : null;
  }
  const f = frame(scene, tree, lay);
  if (POLAR.includes(scene.name)) {
    const half = tree.branch[v] / 2 || 0;
    const e = cladeExtent(tree, lay, scene, v);
    const rPad = padOf(span(f.depth), 0.02, 0.05);
    const a = project(scene, Math.max(0, tree.x[v] - half));
    const b = project(scene, Math.max(Math.max(0, tree.x[v] - half), spec.extendto ?? e.depth + rPad + spec.extend));
    const step = f.step("phi");
    const pad = Number.isFinite(step) && step > 0 ? step / 2 : 0.05;
    return kids.map((c) => {
      const ce = cladeExtent(tree, lay, scene, c);
      const phis = ce.tipPhi[0] <= ce.tipPhi[1] ? ce.tipPhi : ce.phi;
      return sectorPolygon(phis[1] + pad, phis[0] - pad, Math.max(0, Math.min(a, b) - (spec.expand ?? 0)), Math.max(a, b) + (spec.expand ?? 0));
    });
  }
  const swap = scene.swap;
  const rmax = tree.maxX[tree.root];
  const RX = (u) => (swap ? lay.y[u] + 1 : tree.x[u]);
  const RY = (u) => (swap ? rmax - tree.x[u] : lay.y[u] + 1);
  const range = { x: [Infinity, -Infinity], y: [Infinity, -Infinity] };
  const tipY = [];
  for (let u = 0; u < tree.N; u++) {
    if (lay.hidden[u]) continue;
    range.x = [Math.min(range.x[0], RX(u)), Math.max(range.x[1], RX(u))];
    range.y = [Math.min(range.y[0], RY(u)), Math.max(range.y[1], RY(u))];
    if (u < tree.n) tipY.push(RY(u));
  }
  const yStep = medianOf(tipY);
  const padY = Number.isFinite(yStep) && yStep > 0 ? yStep / 2 : padOf(span(range.y), 0.05, 0.5);
  const padX = padOf(span(range.x), 0.02, 0.05);
  const stats = (root) => {
    const s = { x: [Infinity, -Infinity], y: [Infinity, -Infinity] };
    visibleIn(tree, lay, root, (u) => {
      s.x = [Math.min(s.x[0], RX(u)), Math.max(s.x[1], RX(u))];
      s.y = [Math.min(s.y[0], RY(u)), Math.max(s.y[1], RY(u))];
    });
    return s;
  };
  const all = stats(v);
  const half = tree.branch[v] / 2 || 0;
  let xmin = all.x[0] - padX;
  if (scene.name === "rectangular" || scene.name === "slanted") xmin = all.x[0] - half;
  let xmax = all.x[1] + (swap ? padX : 0) + spec.extend;
  if (spec.extendto != null) xmax = spec.extendto;
  xmax = Math.max(xmin, xmax);
  const toWorld = swap ? (x, y) => [x - 1, rmax - y] : (x, y) => [x, y - 1];
  return kids.map((c) => {
    const s = stats(c);
    const ymin = s.y[0] - padY;
    const ymax = swap ? all.y[1] + half : s.y[1] + padY;
    const [x0, y0] = toWorld(xmin, ymin);
    const [x1, y1] = toWorld(xmax, ymax);
    return rectPolygon(Math.min(x0, x1) - spec.expand, Math.max(x0, x1) + spec.expand, Math.min(y0, y1) - spec.expand, Math.max(y0, y1) + spec.expand);
  });
}

function hasVisibleTip(tree, lay, v) {
  for (let t = tree.tipLo[v], e = t + tree.tipCount[v]; t < e; t++) if (!lay.hidden[t]) return true;
  return false;
}

export const labelDrawable = (tree, lay, nodes) => nodes.every((v) => v >= 0 && !lay.hidden[v] && hasVisibleTip(tree, lay, v));

export function cladeLabelGeometry(scene, tree, lay, spec) {
  if (UNROOTED.includes(scene.name) || !labelDrawable(tree, lay, spec.nodes)) return null;
  const c = scene.coords;
  let lo = Infinity;
  let hi = -Infinity;
  let deep = -Infinity;
  for (const v of spec.nodes) {
    const { tipLo, tipCount } = tree;
    for (let t = tipLo[v], e = tipLo[v] + tipCount[v]; t < e; t++) {
      if (lay.hidden[t]) continue;
      const key = c.phi ? c.phi[t] : lay.y[t];
      if (key < lo) lo = key;
      if (key > hi) hi = key;
      if (tree.x[t] > deep) deep = tree.x[t];
    }
  }
  if (lo > hi) return null;
  const f = frame(scene, tree, lay);
  const bar = (spec.align ? f.tipDepth : deep) + spec.barOffset;
  const text = { label: spec.label, rgba: spec.colorRgba, size: spec.fontsize === "auto" ? 12 : spec.fontsize * (96 / 72), box: spec.box ? spec.boxRgba : null, angle: spec.angle, hjust: spec.hjust ?? null, vjust: spec.vjust ?? null };

  if (POLAR.includes(scene.name)) {
    const step = f.step("phi");
    const s = Number.isFinite(step) && step > 0 ? step : 0.05;
    const p0 = lo - spec.extend * s;
    const p1 = hi + spec.extend * s;
    const mid = (p0 + p1) / 2;
    const rho = project(scene, bar);
    const rhoText = project(scene, bar + spec.labelOffset);
    const k = Math.max(24, Math.ceil((Math.abs(p1 - p0) / TAU) * 180));
    const seg = new Float32Array((k - 1) * 4);
    for (let i = 0; i < k - 1; i++) {
      const a0 = p1 + ((p0 - p1) * i) / (k - 1);
      const a1 = p1 + ((p0 - p1) * (i + 1)) / (k - 1);
      seg.set([rho * Math.cos(a0), rho * Math.sin(a0), rho * Math.cos(a1), rho * Math.sin(a1)], i * 4);
    }
    if (spec.angle === "auto") {
      const deg = (-mid * 180) / Math.PI;
      text.angle = Math.cos(mid) < 0 ? deg + 180 : deg;
    }
    return { seg, text: { ...text, x: rhoText * Math.cos(mid), y: rhoText * Math.sin(mid), out: [Math.cos(mid), Math.sin(mid)] } };
  }
  if (spec.angle === "auto") text.angle = 0;
  const y0 = lo - spec.extend;
  const y1 = hi + spec.extend;
  if (scene.swap) return { seg: new Float32Array([y0, bar, y1, bar]), text: { ...text, x: (y0 + y1) / 2, y: bar + spec.labelOffset, out: [0, 1] } };
  return { seg: new Float32Array([bar, y0, bar, y1]), text: { ...text, x: bar + spec.labelOffset, y: (y0 + y1) / 2, out: [1, 0] } };
}

// Justification of a clade label on screen. A set hjust/vjust is used as it is; otherwise the text box lies on the outer
// side of the bar (`out`, a screen direction pointing away from the tips), `gap` pixels from it, at any text angle
// (as clade_label_just() in R).
export function cladeLabelJust(a, out, w, h, gap) {
  const t = (-a.angle * Math.PI) / 180;
  const n = Math.hypot(out[0], out[1]) || 1;
  const along = (out[0] * Math.cos(t) + out[1] * Math.sin(t)) / n;
  const down = (-out[0] * Math.sin(t) + out[1] * Math.cos(t)) / n;
  const side = (dot, extent) => (dot > 0.3 ? -gap / Math.max(extent, 1e-6) : dot < -0.3 ? 1 + gap / Math.max(extent, 1e-6) : 0.5);
  return { hjust: a.hjust ?? side(along, w), vjust: a.vjust ?? side(-down, h) };
}

export const LINEWIDTH_PX = (72.27 / 25.4) * (96 / 72);
const unit = (rgba, alpha = 1) => [rgba[0] / 255, rgba[1] / 255, rgba[2] / 255, (rgba[3] / 255) * alpha];

// Border of a highlight: solid borders are GL line segments, other line types are rings stroked on the canvas
// (their dashes are in screen pixels), blank types draw nothing.
function borderOf(a, outlines) {
  const type = linetypeName(a.linetype ?? "solid");
  if (!a.borderRgba || type === "blank") return { draws: [], rings: [] };
  if (type !== "solid") return { draws: [], rings: outlines.map((o) => Float32Array.from(o)) };
  const width = (a.linewidth ?? 0.5) * LINEWIDTH_PX;
  return { draws: outlines.map((o) => ({ lines: true, verts: closedEdges(o), color: unit(a.borderRgba), width })), rings: [] };
}

// Geometry of one highlight, balance highlight or clade-label layer: GL draws (triangles or line segments), canvas
// texts, bordered rings stroked on the canvas and the collapsed wedge it covers.
export function buildLayerGeometry(scene, tree, lay, layer, mode) {
  const a = layer.params;
  if (layer.type === "highlight") {
    const poly = highlightPolygon(scene, tree, lay, a, mode);
    if (!poly) return null;
    const hit = resolveVisible(tree, lay, a.node);
    // Rounded corners and gradients are drawn on the canvas (grid's roundrect radius and gradient are relative to the panel).
    if (poly.rect && !hit.collapsed && (a.shape === "roundrect" || a.gradient)) return { draws: [], texts: [], rings: [], surface: { rects: [poly.rect], round: a.shape === "roundrect" }, covered: -1 };
    const border = borderOf(a, [poly.outline]);
    const draws = [{ lines: false, verts: poly.fill, color: unit(a.fillRgba, a.alpha) }, ...border.draws];
    return { draws, texts: [], rings: border.rings, covered: hit.collapsed ? hit.v : -1 };
  }
  if (layer.type === "balance_highlight") {
    const polys = balancePolygons(scene, tree, lay, a, mode);
    if (!polys) return null;
    const border = borderOf(a, polys.map((p) => p.outline));
    const draws = [...polys.map((p) => ({ lines: false, verts: p.fill, color: unit(a.fillRgba, a.alpha) })), ...border.draws];
    return { draws, texts: [], rings: border.rings, covered: -1 };
  }
  if (layer.type === "clade_label") {
    const g = cladeLabelGeometry(scene, tree, lay, a);
    if (!g) return null;
    return { draws: [{ lines: true, verts: g.seg, color: unit(a.barRgba ?? a.colorRgba), width: (a.linewidth ?? 0.5) * LINEWIDTH_PX }], texts: [g.text], rings: [], covered: -1 };
  }
  return null;
}
