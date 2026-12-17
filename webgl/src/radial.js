import { BRANCH_BIT, collapsedNodes } from "./geometry.js";

const TAU = 2 * Math.PI;
let openAngle = (15 * Math.PI) / 180;
const ARC_STEP = TAU / 720;
const LEVELS = 20;
const GHOST_EMPTY = { seg: new Float32Array(0), ids: new Int32Array(0), lc: new Int32Array(0), count: 0, cellStart: new Int32Array(1), minY: new Float32Array(0), maxY: new Float32Array(0), cellX0: new Float32Array(0), cellX1: new Float32Array(0) };

export const RADIAL_KINDS = ["fan", "circular", "ape", "radial", "inward_circular"];

const hasArcs = (kind) => kind === "fan" || kind === "circular" || kind === "inward_circular";

let rin = 0;
// Whole-tree rotation (clockwise, radians) and mirror of the picture, applied to every node angle (y down on screen).
let spin = { alpha: 0, mirror: "none" };
export const spinPhi = (phi) => (spin.mirror === "horizontal" ? Math.PI - (phi + spin.alpha) : spin.mirror === "vertical" ? -(phi + spin.alpha) : phi + spin.alpha);
const radiusOf = (r) => (d) => (r ? r - d : d);

export function phiOfRow(kind, row, rows, open = openAngle) {
  const theta = kind === "fan" ? open / 2 + (row / (rows > 1 ? rows - 1 : 1)) * (TAU - open) : (TAU * row) / rows;
  return spinPhi(-theta);
}

function placeApe(tree, lay) {
  const { N, root, firstChild, nextSibling, tipCount, branch } = tree;
  const { hidden, collapsed } = lay;
  const xx = new Float64Array(N);
  const yy = new Float64Array(N);
  const axis = new Float64Array(N);
  const span = new Float64Array(N);
  span[root] = TAU;
  for (let v = root; v < N; v++) {
    if (hidden[v] || collapsed[v]) continue;
    const total = tipCount[v];
    let start = axis[v] - span[v] / 2;
    for (let c = firstChild[v]; c >= 0; c = nextSibling[c]) {
      const alpha = (span[v] * tipCount[c]) / total;
      const beta = start + alpha / 2;
      start += alpha;
      span[c] = alpha;
      axis[c] = beta;
      xx[c] = xx[v] + branch[c] * Math.cos(beta);
      yy[c] = yy[v] + branch[c] * Math.sin(beta);
    }
  }
  const x = new Float32Array(N);
  const y = new Float32Array(N);
  const phi = new Float32Array(N);
  const sp = new Float32Array(N);
  const cos = Math.cos(spin.alpha);
  const sin = Math.sin(spin.alpha);
  const mx = spin.mirror === "horizontal" ? -1 : 1;
  const my = spin.mirror === "vertical" ? -1 : 1;
  for (let v = 0; v < N; v++) {
    if (hidden[v]) continue;
    const px = xx[v];
    const py = -yy[v];
    x[v] = mx * (px * cos - py * sin);
    y[v] = my * (px * sin + py * cos);
    phi[v] = spinPhi(-axis[v]);
    sp[v] = span[v];
  }
  return { x, y, phi, span: sp };
}

export function placeNodes(kind, tree, lay, degrees = 15, orient = null) {
  openAngle = (degrees * Math.PI) / 180;
  spin = { alpha: (((orient?.angle ?? 0) % 360) * Math.PI) / 180, mirror: orient?.mirror ?? "none" };
  rin = kind === "inward_circular" ? 1.25 * tree.maxX[tree.root] : 0;
  if (kind === "ape") return placeApe(tree, lay);
  const { N, x: depth } = tree;
  const { y: row, hidden, rows } = lay;
  const x = new Float32Array(N);
  const y = new Float32Array(N);
  const phi = new Float32Array(N);
  const rad = radiusOf(rin);
  for (let v = 0; v < N; v++) {
    if (hidden[v]) continue;
    const a = phiOfRow(kind, row[v], rows);
    phi[v] = a;
    x[v] = rad(depth[v]) * Math.cos(a);
    y[v] = rad(depth[v]) * Math.sin(a);
  }
  return { x, y, phi, span: null };
}

function buildWedges(kind, tree, lay, c) {
  const nodes = collapsedNodes(tree, lay);
  const m = nodes.length;
  const make = () => new Float32Array(m);
  const w = { nodes, ax: make(), ay: make(), bx: make(), by: make(), p0: make(), p1: make(), near: make(), far: make(), floor: make(), x0: make(), x1: make(), y0: make(), y1: make() };
  const polar = kind !== "ape";
  w.rin = rin;
  for (let i = 0; i < m; i++) {
    const v = nodes[i];
    w.ax[i] = c.x[v];
    w.ay[i] = c.y[v];
    if (polar) {
      w.p0[i] = phiOfRow(kind, lay.start[v], lay.rows);
      w.p1[i] = phiOfRow(kind, lay.start[v] + lay.alloc[v] - 1, lay.rows);
      w.near[i] = tree.minX[v];
      w.far[i] = tree.maxX[v];
      w.floor[i] = tree.x[v];
    } else {
      w.bx[i] = c.x[v];
      w.by[i] = c.y[v];
      w.p0[i] = c.phi[v] - c.span[v] / 2;
      w.p1[i] = c.phi[v] + c.span[v] / 2;
      w.near[i] = tree.minX[v] - tree.x[v];
      w.far[i] = tree.maxX[v] - tree.x[v];
    }
    const f = radiusOf(rin)(w.far[i]);
    const px = [w.ax[i], w.bx[i] + f * Math.cos(w.p0[i]), w.bx[i] + f * Math.cos(w.p1[i])];
    const py = [w.ay[i], w.by[i] + f * Math.sin(w.p0[i]), w.by[i] + f * Math.sin(w.p1[i])];
    w.x0[i] = Math.min(...px);
    w.x1[i] = Math.max(...px);
    w.y0[i] = Math.min(...py);
    w.y1[i] = Math.max(...py);
  }
  return w;
}

function wedgeTriangle(w, i, scale, mode, out, o) {
  const minW = 2 / scale;
  const minH = 3 / scale;
  let p0 = w.p0[i];
  let p1 = w.p1[i];
  const rad = radiusOf(w.rin);
  const far = rad(Math.max(w.far[i], w.floor[i] + minW));
  const near = rad(Math.max(w.near[i], w.floor[i] + minW));
  if (Math.abs(p1 - p0) * Math.abs(far) < minH) {
    const mid = (p0 + p1) / 2;
    const half = minH / (2 * Math.abs(far));
    p0 = mid - half;
    p1 = mid + half;
  }
  let l1 = far;
  let l2 = far;
  let a1 = p0;
  let a2 = p1;
  if (mode === "min") {
    l1 = l2 = near;
  } else if (mode === "mixed") {
    l1 = near;
    a1 = p1;
    a2 = p0;
  }
  const bx = w.bx[i];
  const by = w.by[i];
  out[o] = w.ax[i];
  out[o + 1] = w.ay[i];
  out[o + 2] = bx + l1 * Math.cos(a1);
  out[o + 3] = by + l1 * Math.sin(a1);
  out[o + 4] = bx + l2 * Math.cos(a2);
  out[o + 5] = by + l2 * Math.sin(a2);
}

function subtreeLevels(tree, lay, c, w) {
  const { n, N, root, parent } = tree;
  const { hidden } = lay;
  const x0 = Float32Array.from(c.x);
  const x1 = Float32Array.from(c.x);
  const y0 = Float32Array.from(c.y);
  const y1 = Float32Array.from(c.y);
  for (let i = 0; i < w.nodes.length; i++) {
    const v = w.nodes[i];
    x0[v] = w.x0[i];
    x1[v] = w.x1[i];
    y0[v] = w.y0[i];
    y1[v] = w.y1[i];
  }
  const merge = (v) => {
    const p = parent[v];
    if (x0[v] < x0[p]) x0[p] = x0[v];
    if (x1[v] > x1[p]) x1[p] = x1[v];
    if (y0[v] < y0[p]) y0[p] = y0[v];
    if (y1[v] > y1[p]) y1[p] = y1[v];
  };
  for (let v = 0; v < n; v++) if (!hidden[v] && parent[v] >= 0) merge(v);
  for (let v = N - 1; v > root; v--) if (!hidden[v]) merge(v);
  const extent = (v) => Math.max(x1[v] - x0[v], y1[v] - y0[v]);
  const top = extent(root);
  const e0 = top > 0 ? top / 2 ** (LEVELS - 1) : 1;
  const level = new Uint8Array(N);
  for (let v = 0; v < N; v++) {
    if (hidden[v]) continue;
    const e = extent(v);
    level[v] = e > e0 ? Math.min(LEVELS - 1, Math.floor(Math.log2(e / e0))) : 0;
  }
  return { level, e0, box: [x0[root], y0[root], x1[root], y1[root]] };
}

function sortByCell(tmp, cellOf, owner, lcOf, S, cells, counts) {
  for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
  const fill = counts.slice(0, cells);
  const seg = new Float32Array(S * 4);
  const ids = new Int32Array(S * 2);
  const lc = lcOf ? new Int32Array(S * 2) : null;
  for (let i = 0; i < S; i++) {
    const slot = fill[cellOf[i]]++;
    ids[slot * 2] = ids[slot * 2 + 1] = owner[i];
    if (lc) lc[slot * 2] = lc[slot * 2 + 1] = lcOf[i];
    const d = slot * 4;
    const q = i * 4;
    seg[d] = tmp[q];
    seg[d + 1] = tmp[q + 1];
    seg[d + 2] = tmp[q + 2];
    seg[d + 3] = tmp[q + 3];
  }
  return { seg, ids, lc };
}

export function buildRadialGeometry(kind, tree, lay, c, w) {
  const { n, N, root, parent, firstChild, nextSibling, tipCount, x: depth, maxX } = tree;
  const { hidden, collapsed } = lay;
  const rad = radiusOf(rin);
  const { level, e0, box } = subtreeLevels(tree, lay, c, w);

  const arcSegs = new Uint16Array(N);
  const arcLo = new Float32Array(N);
  const arcHi = new Float32Array(N);
  let S = 0;
  for (let v = 0; v < N; v++) {
    if (hidden[v]) continue;
    if (v !== root) S++;
    if (!hasArcs(kind) || v < n || collapsed[v] || tipCount[v] < 2 || !(rad(depth[v]) > 0)) continue;
    let lo = Infinity;
    let hi = -Infinity;
    for (let ch = firstChild[v]; ch >= 0; ch = nextSibling[ch]) {
      if (c.phi[ch] < lo) lo = c.phi[ch];
      if (c.phi[ch] > hi) hi = c.phi[ch];
    }
    if (hi > lo) {
      arcLo[v] = lo;
      arcHi[v] = hi;
      arcSegs[v] = Math.ceil((hi - lo) / ARC_STEP);
      S += arcSegs[v];
    }
  }

  const G = Math.min(32, Math.max(1, Math.ceil(Math.sqrt(S / 256))));
  const bins = G * G;
  const cells = LEVELS * bins;
  const bw = Math.max(box[2] - box[0], 1e-12);
  const bh = Math.max(box[3] - box[1], 1e-12);
  const tile = (mx, my) => {
    const gx = Math.min(G - 1, Math.max(0, Math.floor(((mx - box[0]) / bw) * G)));
    const gy = Math.min(G - 1, Math.max(0, Math.floor(((my - box[1]) / bh) * G)));
    return gy * G + gx;
  };

  const makeSink = (count) => ({
    tmp: new Float32Array(count * 4),
    cellOf: new Int32Array(count),
    owner: new Int32Array(count),
    lcOf: new Int32Array(count),
    counts: new Int32Array(cells + 1),
    cx0: new Float32Array(cells).fill(Infinity),
    cx1: new Float32Array(cells).fill(-Infinity),
    cy0: new Float32Array(cells).fill(Infinity),
    cy1: new Float32Array(cells).fill(-Infinity),
    s: 0,
  });
  const push = (k, x0, y0, x1, y1, lv, id, lcv) => {
    const cell = lv * bins + tile((x0 + x1) * 0.5, (y0 + y1) * 0.5);
    const o = k.s * 4;
    k.tmp[o] = x0;
    k.tmp[o + 1] = y0;
    k.tmp[o + 2] = x1;
    k.tmp[o + 3] = y1;
    k.owner[k.s] = id;
    k.lcOf[k.s] = lcv;
    k.cellOf[k.s++] = cell;
    k.counts[cell + 1]++;
    const a = Math.min(x0, x1);
    const b = Math.max(x0, x1);
    const d = Math.min(y0, y1);
    const e = Math.max(y0, y1);
    if (a < k.cx0[cell]) k.cx0[cell] = a;
    if (b > k.cx1[cell]) k.cx1[cell] = b;
    if (d < k.cy0[cell]) k.cy0[cell] = d;
    if (e > k.cy1[cell]) k.cy1[cell] = e;
  };

  const main = makeSink(S);
  let ghostCount = 0;
  for (let v = 0; v < N; v++) {
    if (hidden[v]) continue;
    if (v !== root) {
      const p = parent[v];
      const lv = level[p];
      if (hasArcs(kind)) {
        const a = c.phi[v];
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        push(main, rad(depth[p]) * cs, rad(depth[p]) * sn, rad(depth[v]) * cs, rad(depth[v]) * sn, lv, v | BRANCH_BIT, 0);
      } else {
        push(main, c.x[p], c.y[p], c.x[v], c.y[v], lv, v | BRANCH_BIT, 0);
      }
      if (hasArcs(kind) && v >= n && !collapsed[v] && tipCount[v] > 1 && maxX[v] > depth[v]) ghostCount++;
    }
    const k = arcSegs[v];
    if (k) {
      const r = rad(depth[v]);
      const lo = arcLo[v];
      const step = (arcHi[v] - lo) / k;
      for (let j = 0; j < k; j++) {
        const a = lo + step * j;
        const b = a + step;
        push(main, r * Math.cos(a), r * Math.sin(a), r * Math.cos(b), r * Math.sin(b), level[v], v, 0);
      }
    }
  }
  const packed = sortByCell(main.tmp, main.cellOf, main.owner, null, S, cells, main.counts);

  let ghost = GHOST_EMPTY;
  if (ghostCount) {
    const g = makeSink(ghostCount);
    for (let v = n; v < N; v++) {
      if (v === root || hidden[v] || collapsed[v] || tipCount[v] < 2 || !(maxX[v] > depth[v])) continue;
      const a = c.phi[v];
      push(g, c.x[v], c.y[v], rad(maxX[v]) * Math.cos(a), rad(maxX[v]) * Math.sin(a), level[parent[v]], v, level[v]);
    }
    const gp = sortByCell(g.tmp, g.cellOf, g.owner, g.lcOf, g.s, cells, g.counts);
    ghost = { seg: gp.seg, ids: gp.ids, lc: gp.lc, count: g.s, cellStart: g.counts, minY: g.cy0, maxY: g.cy1, cellX0: g.cx0, cellX1: g.cx1 };
  }

  const rho = maxX[root];
  const polar = kind !== "ape";
  const spacing = polar ? (((kind === "fan" ? TAU - openAngle : TAU) * Math.abs(rad(rho))) / Math.max(lay.rows - 1, 1)) : Math.sqrt((bw * bh) / Math.max(n, 1));
  return {
    seg: packed.seg,
    ids: packed.ids,
    nTips: n,
    count: S,
    levels: LEVELS,
    bins,
    cellStart: main.counts,
    minY: main.cy0,
    maxY: main.cy1,
    cellX0: main.cx0,
    cellX1: main.cx1,
    rows: lay.rows,
    maxX: rho,
    ghost,
    e0,
    iso: true,
    box,
    spacing,
    level,
  };
}

function buildGrid(tree, lay, c, box) {
  const { N } = tree;
  const { hidden } = lay;
  let m = 0;
  for (let v = 0; v < N; v++) if (!hidden[v]) m++;
  const G = Math.min(512, Math.max(1, Math.ceil(Math.sqrt(m / 2))));
  const cw = Math.max(box[2] - box[0], 1e-12) / G;
  const ch = Math.max(box[3] - box[1], 1e-12) / G;
  const cellOf = new Int32Array(N).fill(-1);
  const start = new Int32Array(G * G + 1);
  for (let v = 0; v < N; v++) {
    if (hidden[v]) continue;
    const gx = Math.min(G - 1, Math.max(0, Math.floor((c.x[v] - box[0]) / cw)));
    const gy = Math.min(G - 1, Math.max(0, Math.floor((c.y[v] - box[1]) / ch)));
    cellOf[v] = gy * G + gx;
    start[cellOf[v] + 1]++;
  }
  for (let i = 0; i < G * G; i++) start[i + 1] += start[i];
  const fill = start.slice(0, G * G);
  const ids = new Int32Array(m);
  for (let v = 0; v < N; v++) if (cellOf[v] >= 0) ids[fill[cellOf[v]]++] = v;
  return { G, cw, ch, x0: box[0], y0: box[1], start, ids };
}

function cellRange(g, xa, ya, xb, yb) {
  const clamp = (v) => Math.min(g.G - 1, Math.max(0, v));
  return [clamp(Math.floor((xa - g.x0) / g.cw)), clamp(Math.floor((ya - g.y0) / g.ch)), clamp(Math.floor((xb - g.x0) / g.cw)), clamp(Math.floor((yb - g.y0) / g.ch))];
}

function gridPick(g, c, view, px, py, radius) {
  const wx = view.cx + (px - view.w / 2) / view.sx;
  const wy = view.cy + (py - view.h / 2) / view.sy;
  const rx = radius / view.sx;
  const ry = radius / view.sy;
  const [gx0, gy0, gx1, gy1] = cellRange(g, wx - rx, wy - ry, wx + rx, wy + ry);
  let best = -1;
  let bestD = radius * radius;
  for (let gy = gy0; gy <= gy1; gy++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      const cell = gy * g.G + gx;
      for (let i = g.start[cell]; i < g.start[cell + 1]; i++) {
        const v = g.ids[i];
        const dx = (c.x[v] - wx) * view.sx;
        const dy = (c.y[v] - wy) * view.sy;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = v;
        }
      }
    }
  }
  return best;
}

function gridTips(g, c, tree, view, limit) {
  const hw = view.w / 2 / view.sx;
  const hh = view.h / 2 / view.sy;
  const [gx0, gy0, gx1, gy1] = cellRange(g, view.cx - hw, view.cy - hh, view.cx + hw, view.cy + hh);
  const out = [];
  for (let gy = gy0; gy <= gy1; gy++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      const cell = gy * g.G + gx;
      for (let i = g.start[cell]; i < g.start[cell + 1]; i++) {
        const v = g.ids[i];
        if (v >= tree.n || Math.abs(c.x[v] - view.cx) > hw || Math.abs(c.y[v] - view.cy) > hh) continue;
        if (out.length >= limit) return [];
        out.push(v);
      }
    }
  }
  return out;
}

function arcCount(a, b) {
  return Math.max(1, Math.ceil(Math.abs(b - a) / ARC_STEP));
}

function radialHighlight(kind, tree, lay, c, node, rinScene) {
  const { n, root, parent, tipLo, tipCount, intEnd, x: depth } = tree;
  const none = { ranges: [0, 0, 0, 0], path: new Float32Array(0) };
  if (node < 0 || lay.hidden[node]) return none;
  const ranges = node < n ? [node, node + 1, 0, 0] : [tipLo[node], tipLo[node] + tipCount[node], node, intEnd[node]];
  const arcs = hasArcs(kind);
  const rad = radiusOf(rinScene);
  const arcOf = (u) => (arcs && rad(depth[parent[u]]) > 0 && c.phi[u] !== c.phi[parent[u]] ? arcCount(c.phi[u], c.phi[parent[u]]) : 0);

  let floats = 0;
  for (let u = node; u !== root && u >= 0; u = parent[u]) floats += 4 + arcOf(u) * 4;
  const path = new Float32Array(floats);
  let o = 0;
  const seg = (x0, y0, x1, y1) => {
    path[o++] = x0;
    path[o++] = y0;
    path[o++] = x1;
    path[o++] = y1;
  };
  for (let u = node; u !== root && u >= 0; u = parent[u]) {
    const p = parent[u];
    if (!arcs) {
      seg(c.x[p], c.y[p], c.x[u], c.y[u]);
      continue;
    }
    const a = c.phi[u];
    seg(rad(depth[p]) * Math.cos(a), rad(depth[p]) * Math.sin(a), c.x[u], c.y[u]);
    const k = arcOf(u);
    const r = rad(depth[p]);
    const b = c.phi[p];
    for (let j = 0; j < k; j++) {
      const s0 = a + ((b - a) * j) / k;
      const s1 = a + ((b - a) * (j + 1)) / k;
      seg(r * Math.cos(s0), r * Math.sin(s0), r * Math.cos(s1), r * Math.sin(s1));
    }
  }
  return { ranges, path };
}

export function createRadialScene(kind, tree, lay, degrees = 15, orient = null, lazyIndex = false) {
  let t = performance.now();
  const coords = placeNodes(kind, tree, lay, degrees, orient);
  const rinScene = rin;
  const wedges = buildWedges(kind, tree, lay, coords);
  const tPlace = performance.now() - t;
  t = performance.now();
  const geom = buildRadialGeometry(kind, tree, lay, coords, wedges);
  const tGeometry = performance.now() - t + tPlace;
  t = performance.now();
  // The pick grid is built on first use after an edit (at load it is built at once, so that the load timings keep it).
  let grid = lazyIndex ? null : buildGrid(tree, lay, coords, geom.box);
  const gridOf = () => (grid ??= buildGrid(tree, lay, coords, geom.box));
  const tIndex = performance.now() - t;
  const { level } = geom;
  const parent = tree.parent;
  const tri = new Float32Array(6);

  const toPx = (view, wx, wy) => [view.screenX(wx), (wy - view.cy) * view.sy + view.h / 2];

  return {
    name: kind,
    iso: true,
    mirror: !!orient && orient.mirror !== "none",
    rin: rinScene,
    open: (degrees * Math.PI) / 180,
    geom,
    coords,
    get index() {
      return grid;
    },
    wedgeNodes: wedges.nodes,
    tGeometry,
    tIndex,
    pick: (view, px, py, radius) => gridPick(gridOf(), coords, view, px, py, radius),
    highlight: (v) => radialHighlight(kind, tree, lay, coords, v, rinScene),
    tipsInView: (view, limit) => gridTips(gridOf(), coords, tree, view, limit),
    spacing: (view) => (kind === "ape" ? Infinity : view.sx * geom.spacing),
    point: (v) => [coords.x[v], coords.y[v]],
    fit(view, outer = 0) {
      const [x0, y0, x1, y1] = outer > 0 ? [Math.min(geom.box[0], -outer), Math.min(geom.box[1], -outer), Math.max(geom.box[2], outer), Math.max(geom.box[3], outer)] : geom.box;
      view.fitBox(x1 - x0, y1 - y0, (x0 + x1) / 2, (y0 + y1) / 2);
    },
    tipLabel(v, view, align = false) {
      const a = coords.phi[v];
      const r = align && kind !== "ape" ? radiusOf(rinScene)(tree.maxX[tree.root]) : 0;
      const [px, py] = r ? toPx(view, r * Math.cos(a), r * Math.sin(a)) : toPx(view, coords.x[v], coords.y[v]);
      const flip = Math.cos(a) < -1e-6;
      const out = kind === "inward_circular" ? -4 : 4;
      return [px + out * Math.cos(a), py + out * Math.sin(a), flip ? a + Math.PI : a, flip !== (kind === "inward_circular") ? "right" : "left", flip];
    },
    wedgeVertices(view, minLevel, mode) {
      const m = wedges.nodes.length;
      const fill = new Float32Array(m * 6);
      const edge = new Float32Array(m * 12);
      const ids = new Int32Array(m);
      const hw = view.w / 2 / view.sx;
      const hh = view.h / 2 / view.sy;
      const pad = 4 / view.sx;
      let k = 0;
      for (let i = 0; i < m; i++) {
        if (wedges.x1[i] < view.cx - hw - pad || wedges.x0[i] > view.cx + hw + pad || wedges.y1[i] < view.cy - hh - pad || wedges.y0[i] > view.cy + hh + pad) continue;
        if (minLevel > 0 && level[parent[wedges.nodes[i]]] < minLevel) continue;
        wedgeTriangle(wedges, i, view.sx, mode, tri, 0);
        fill.set(tri, k * 6);
        edge.set([tri[0], tri[1], tri[2], tri[3], tri[2], tri[3], tri[4], tri[5], tri[4], tri[5], tri[0], tri[1]], k * 12);
        ids[k] = wedges.nodes[i];
        k++;
      }
      return { fill: fill.subarray(0, k * 6), edge: edge.subarray(0, k * 12), ids: ids.subarray(0, k), count: k };
    },
    wedgePolygon(v, mode) {
      const i = wedges.nodes.indexOf(v);
      if (i < 0) return null;
      wedgeTriangle(wedges, i, Infinity, mode, tri, 0);
      return Float32Array.from(tri);
    },
    wedgeHit(view, px, py, mode) {
      let best = -1;
      const hw = view.w / 2 / view.sx;
      const hh = view.h / 2 / view.sy;
      for (let i = 0; i < wedges.nodes.length; i++) {
        if (wedges.x1[i] < view.cx - hw || wedges.x0[i] > view.cx + hw || wedges.y1[i] < view.cy - hh || wedges.y0[i] > view.cy + hh) continue;
        wedgeTriangle(wedges, i, view.sx, mode, tri, 0);
        const [ax, ay] = toPx(view, tri[0], tri[1]);
        const [bx, by] = toPx(view, tri[2], tri[3]);
        const [cx, cy] = toPx(view, tri[4], tri[5]);
        const d = (x1, y1, x2, y2) => (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
        const d1 = d(ax, ay, bx, by);
        const d2 = d(bx, by, cx, cy);
        const d3 = d(cx, cy, ax, ay);
        const inside = !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
        if (inside || Math.hypot(px - ax, py - ay) < 6) best = wedges.nodes[i];
      }
      return best;
    },
    wedgeLabels(view, mode) {
      const out = [];
      const hw = view.w / 2 / view.sx;
      const hh = view.h / 2 / view.sy;
      for (let i = 0; i < wedges.nodes.length; i++) {
        if (wedges.x1[i] < view.cx - hw || wedges.x0[i] > view.cx + hw || wedges.y1[i] < view.cy - hh || wedges.y0[i] > view.cy + hh) continue;
        wedgeTriangle(wedges, i, view.sx, mode, tri, 0);
        const [ax, ay] = toPx(view, tri[0], tri[1]);
        const [bx, by] = toPx(view, tri[2], tri[3]);
        const [cx, cy] = toPx(view, tri[4], tri[5]);
        const mx = (bx + cx) / 2;
        const my = (by + cy) / 2;
        const reach = Math.hypot(mx - ax, my - ay);
        if (Math.hypot(bx - cx, by - cy) < 8 || reach < 20) continue;
        out.push([wedges.nodes[i], mx + ((mx - ax) / reach) * 8, my + ((my - ay) / reach) * 8]);
      }
      return out;
    },
  };
}
