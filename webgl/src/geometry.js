const log2floor = (v) => 31 - Math.clz32(v | 1);

// Branch curvature (adjust_branch_curvature()): the corner between a parent's connecting line and a child branch becomes
// a quarter ellipse with semi-axes curvature * length (along the branch) and curvature * gap (along the connecting line),
// where gap is the distance of the corner to the nearest corner of a sibling on the same side, or to the parent.
// Siblings on one side therefore use disjoint stretches of the connecting line and never cross.
export const CURVE_ARC_SEGMENTS = 12;
const CURVE_EPS = 1e-9;

// Children on one side of their parent, nearest first, with the gap of each to the one before it.
function sideGaps(tree, lay, p, out) {
  const { firstChild, nextSibling } = tree;
  const { y, hidden } = lay;
  const up = [];
  const down = [];
  for (let c = firstChild[p]; c >= 0; c = nextSibling[c]) {
    if (hidden[c]) continue;
    const d = y[c] - y[p];
    if (d > CURVE_EPS) down.push(c);
    else if (d < -CURVE_EPS) up.push(c);
    else out[c] = 0;
  }
  for (const list of [up, down]) {
    list.sort((a, b) => Math.abs(y[a] - y[p]) - Math.abs(y[b] - y[p]));
    let prev = 0;
    for (const c of list) {
      const d = Math.abs(y[c] - y[p]);
      out[c] = d - prev;
      prev = d;
    }
  }
}

// The arc of branch v as a polyline [x0, y0, x1, y1, ...] from where it leaves the parent's connecting line to where it
// meets the straight rest of the branch, or null for a straight elbow. `gap` is the gap of v on its side (see sideGaps).
export function curvedBranch(tree, lay, v, curvature, gap) {
  const p = tree.parent[v];
  const px = tree.x[p];
  const H = tree.x[v] - px;
  const dy = lay.y[v] - lay.y[p];
  const ax = curvature * H;
  const bx = curvature * gap;
  if (!(Math.abs(dy) > CURVE_EPS && H > CURVE_EPS && ax > CURVE_EPS && bx > CURVE_EPS)) return null;
  const s = Math.sign(dy);
  const ox = px + ax;
  const oy = lay.y[v] - s * bx;
  const pts = [];
  for (let j = 0; j <= CURVE_ARC_SEGMENTS; j++) {
    const phi = (j / CURVE_ARC_SEGMENTS) * (Math.PI / 2);
    pts.push(ox - ax * Math.cos(phi), oy + s * bx * Math.sin(phi));
  }
  return pts;
}

// Gap of every visible child, by node index.
export function elbowGaps(tree, lay) {
  const gap = new Float64Array(tree.N);
  for (let p = tree.n; p < tree.N; p++) if (!lay.hidden[p] && !lay.collapsed[p]) sideGaps(tree, lay, p, gap);
  return gap;
}

// Parent -> child branch segments (start at the parent end) carry this flag in ids, used for the branch gradient; connectors, arcs and LOD extension lines do not.
export const BRANCH_BIT = 1 << 30;
export const ID_MASK = BRANCH_BIT - 1;

export function buildGeometry(tree, lay, slanted = false, curvature = 0) {
  const { n, N, root, parent, firstChild, nextSibling, x, tipCount, maxX } = tree;
  const { y, hidden, collapsed, rows } = lay;
  const curved = curvature > 0 && !slanted;
  const gap = curved ? elbowGaps(tree, lay) : null;
  const paths = curved ? new Map() : null;
  // Per parent and side, how far along the connecting line the outermost child's curve leaves it.
  const reach = curved ? new Map() : null;

  let S = 0;
  for (let v = 0; v < N; v++) {
    if (hidden[v]) continue;
    if (v !== root) {
      const path = curved ? curvedBranch(tree, lay, v, curvature, gap[v]) : null;
      if (path) {
        paths.set(v, path);
        S += path.length / 2 - 1 + (tree.x[v] - path[path.length - 2] > CURVE_EPS ? 1 : 0);
      } else S++;
    }
    if (!curved && !slanted && v >= n && !collapsed[v] && tipCount[v] > 1) S++;
  }
  if (curved) {
    for (let p = n; p < N; p++) {
      if (hidden[p] || collapsed[p] || tipCount[p] < 2) continue;
      for (let c = firstChild[p]; c >= 0; c = nextSibling[c]) {
        if (hidden[c]) continue;
        const d = y[c] - y[p];
        if (Math.abs(d) <= CURVE_EPS) continue;
        const leave = Math.abs(d) - (paths.has(c) ? curvature * gap[c] : 0);
        const key = p * 2 + (d > 0 ? 1 : 0);
        if (!(reach.get(key) >= leave)) reach.set(key, leave);
      }
    }
    for (const [key, leave] of reach) if (leave > CURVE_EPS) S++;
  }

  const levels = log2floor(Math.max(n, 2)) + 1;
  const bins = Math.min(4096, Math.max(1, Math.ceil(rows / 256)));
  const cells = levels * bins;
  const tmp = new Float32Array(S * 4);
  const cellOf = new Int32Array(S);
  const counts = new Int32Array(cells + 1);
  const minY = new Float32Array(cells).fill(Infinity);
  const maxY = new Float32Array(cells).fill(-Infinity);

  let s = 0;
  const owner = new Int32Array(S);
  const push = (x0, y0, x1, y1, level, id) => {
    const mid = (y0 + y1) * 0.5;
    const bin = Math.min(bins - 1, Math.floor((mid / rows) * bins));
    const cell = level * bins + bin;
    const o = s * 4;
    tmp[o] = x0;
    tmp[o + 1] = y0;
    tmp[o + 2] = x1;
    tmp[o + 3] = y1;
    owner[s] = id;
    cellOf[s++] = cell;
    counts[cell + 1]++;
    const lo = y0 < y1 ? y0 : y1;
    const hi = y0 < y1 ? y1 : y0;
    if (lo < minY[cell]) minY[cell] = lo;
    if (hi > maxY[cell]) maxY[cell] = hi;
  };

  for (let v = 0; v < N; v++) {
    if (hidden[v]) continue;
    if (v !== root) {
      const p = parent[v];
      const path = curved ? paths.get(v) : null;
      if (path) {
        const level = log2floor(tipCount[p]);
        for (let i = 0; i + 3 < path.length; i += 2) push(path[i], path[i + 1], path[i + 2], path[i + 3], level, v | BRANCH_BIT);
        const last = path.length;
        if (x[v] - path[last - 2] > CURVE_EPS) push(path[last - 2], path[last - 1], x[v], y[v], level, v | BRANCH_BIT);
      } else push(x[p], slanted ? y[p] : y[v], x[v], y[v], log2floor(tipCount[p]), v | BRANCH_BIT);
    }
    if (curved && v >= n && !collapsed[v] && tipCount[v] > 1) {
      for (const side of [0, 1]) {
        const leave = reach.get(v * 2 + side);
        if (!(leave > CURVE_EPS)) continue;
        const sign = side ? 1 : -1;
        push(x[v], y[v], x[v], y[v] + sign * leave, log2floor(tipCount[v]), v);
      }
    } else if (!slanted && v >= n && !collapsed[v] && tipCount[v] > 1) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let c = firstChild[v]; c >= 0; c = nextSibling[c]) {
        if (y[c] < lo) lo = y[c];
        if (y[c] > hi) hi = y[c];
      }
      push(x[v], lo, x[v], hi, log2floor(tipCount[v]), v);
    }
  }

  for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
  const fill = counts.slice(0, cells);
  const seg = new Float32Array(S * 4);
  const ids = new Int32Array(S * 2);
  for (let i = 0; i < S; i++) {
    const slot = fill[cellOf[i]]++;
    ids[slot * 2] = owner[i];
    ids[slot * 2 + 1] = owner[i];
    const dst = slot * 4;
    const src = i * 4;
    seg[dst] = tmp[src];
    seg[dst + 1] = tmp[src + 1];
    seg[dst + 2] = tmp[src + 2];
    seg[dst + 3] = tmp[src + 3];
  }

  const ghost = buildGhosts(tree, lay, levels, bins);
  return { seg, ids, nTips: n, count: S, levels, bins, cellStart: counts, minY, maxY, rows, maxX: maxX[root], ghost, e0: 1, iso: false };
}

function buildGhosts(tree, lay, levels, bins) {
  const { n, N, root, parent, x, maxX, tipCount } = tree;
  const { y, hidden, collapsed, rows } = lay;
  const cells = levels * bins;
  const counts = new Int32Array(cells + 1);
  const minY = new Float32Array(cells).fill(Infinity);
  const maxY = new Float32Array(cells).fill(-Infinity);
  const picked = new Int32Array(N - n);
  const cellOf = new Int32Array(N - n);
  let G = 0;
  for (let v = n; v < N; v++) {
    if (v === root || hidden[v] || collapsed[v] || tipCount[v] < 2 || !(maxX[v] > x[v])) continue;
    const cell = log2floor(tipCount[parent[v]]) * bins + Math.min(bins - 1, Math.floor((y[v] / rows) * bins));
    cellOf[G] = cell;
    picked[G++] = v;
    counts[cell + 1]++;
    if (y[v] < minY[cell]) minY[cell] = y[v];
    if (y[v] > maxY[cell]) maxY[cell] = y[v];
  }
  for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
  const fill = counts.slice(0, cells);
  const seg = new Float32Array(G * 4);
  const ids = new Int32Array(G * 2);
  const lc = new Int32Array(G * 2);
  for (let i = 0; i < G; i++) {
    const v = picked[i];
    const slot = fill[cellOf[i]]++;
    const o = slot * 4;
    seg[o] = x[v];
    seg[o + 1] = y[v];
    seg[o + 2] = maxX[v];
    seg[o + 3] = y[v];
    ids[slot * 2] = ids[slot * 2 + 1] = v;
    lc[slot * 2] = lc[slot * 2 + 1] = log2floor(tipCount[v]);
  }
  return { seg, ids, lc, count: G, cellStart: counts, minY, maxY };
}

// Geometry of the rectangular family that does not depend on which clades are collapsed. Collapsing changes only the
// rows, never the depth (x) or the LOD level of a branch, and every segment end sits at the y of one fixed node: a
// branch at its own node, a connecting line between the first and the last child of its node, a LOD extension at its
// node. A vertex therefore stores (x, node) and the renderer reads y from a per-node texture, so a collapse needs a new
// layout and a texture upload but no new geometry. `lay0` is the layout without any collapsed clade; the cells (LOD level
// x row bin) and their initial ranges come from it, the ranges of the current layout are taken by the renderer.
export const MAX_REF_NODES = 1 << 24;

export function buildRefGeometry(tree, lay0) {
  const { n, N, root, parent, firstChild, nextSibling, x, tipCount, maxX } = tree;
  const { y, rows } = lay0;
  const lastChild = new Int32Array(N).fill(-1);
  for (let v = n; v < N; v++) {
    let c = firstChild[v];
    if (c < 0) continue;
    while (nextSibling[c] >= 0) c = nextSibling[c];
    lastChild[v] = c;
  }
  let S = N - 1;
  for (let v = n; v < N; v++) if (tipCount[v] > 1) S++;

  const levels = log2floor(Math.max(n, 2)) + 1;
  const bins = Math.min(4096, Math.max(1, Math.ceil(rows / 256)));
  const cells = levels * bins;
  const tmp = new Float32Array(S * 4);
  const cellOf = new Int32Array(S);
  const owner = new Int32Array(S);
  const counts = new Int32Array(cells + 1);
  const minY = new Float32Array(cells).fill(Infinity);
  const maxY = new Float32Array(cells).fill(-Infinity);
  let s = 0;
  const push = (x0, r0, x1, r1, level, id) => {
    const y0 = y[r0];
    const y1 = y[r1];
    const cell = level * bins + Math.min(bins - 1, Math.floor(((y0 + y1) * 0.5 / rows) * bins));
    const o = s * 4;
    tmp[o] = x0;
    tmp[o + 1] = r0;
    tmp[o + 2] = x1;
    tmp[o + 3] = r1;
    owner[s] = id;
    cellOf[s++] = cell;
    counts[cell + 1]++;
    const lo = y0 < y1 ? y0 : y1;
    const hi = y0 < y1 ? y1 : y0;
    if (lo < minY[cell]) minY[cell] = lo;
    if (hi > maxY[cell]) maxY[cell] = hi;
  };
  for (let v = 0; v < N; v++) {
    if (v !== root) push(x[parent[v]], v, x[v], v, log2floor(tipCount[parent[v]]), v | BRANCH_BIT);
    if (v >= n && tipCount[v] > 1) push(x[v], firstChild[v], x[v], lastChild[v], log2floor(tipCount[v]), v);
  }
  for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
  const fill = counts.slice(0, cells);
  const seg = new Float32Array(S * 4);
  const ids = new Int32Array(S * 2);
  for (let i = 0; i < S; i++) {
    const slot = fill[cellOf[i]]++;
    ids[slot * 2] = ids[slot * 2 + 1] = owner[i];
    const o = slot * 4;
    const q = i * 4;
    seg[o] = tmp[q];
    seg[o + 1] = tmp[q + 1];
    seg[o + 2] = tmp[q + 2];
    seg[o + 3] = tmp[q + 3];
  }

  const ref = new Int32Array(S * 2);
  for (let i = 0; i < S; i++) {
    ref[i * 2] = seg[i * 4 + 1];
    ref[i * 2 + 1] = seg[i * 4 + 3];
  }
  const ghost = buildRefGhosts(tree, lay0, levels, bins);
  const g = { seg, ref, ids, nTips: n, count: S, levels, bins, cellStart: counts, minY, maxY, rows, maxX: maxX[root], ghost, e0: 1, iso: false, yref: true, source: tree, depth: x };
  fillRows(g, lay0);
  g.filledFor = lay0;
  return g;
}

function buildRefGhosts(tree, lay0, levels, bins) {
  const { n, N, root, parent, x, maxX, tipCount } = tree;
  const { y, rows } = lay0;
  const cells = levels * bins;
  const counts = new Int32Array(cells + 1);
  const minY = new Float32Array(cells).fill(Infinity);
  const maxY = new Float32Array(cells).fill(-Infinity);
  const picked = new Int32Array(N - n);
  const cellOf = new Int32Array(N - n);
  let G = 0;
  for (let v = n; v < N; v++) {
    if (v === root || tipCount[v] < 2 || !(maxX[v] > x[v])) continue;
    const cell = log2floor(tipCount[parent[v]]) * bins + Math.min(bins - 1, Math.floor((y[v] / rows) * bins));
    cellOf[G] = cell;
    picked[G++] = v;
    counts[cell + 1]++;
    if (y[v] < minY[cell]) minY[cell] = y[v];
    if (y[v] > maxY[cell]) maxY[cell] = y[v];
  }
  for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
  const fill = counts.slice(0, cells);
  const seg = new Float32Array(G * 4);
  const ids = new Int32Array(G * 2);
  const lc = new Int32Array(G * 2);
  for (let i = 0; i < G; i++) {
    const v = picked[i];
    const slot = fill[cellOf[i]]++;
    const o = slot * 4;
    seg[o] = x[v];
    seg[o + 1] = v;
    seg[o + 2] = maxX[v];
    seg[o + 3] = v;
    ids[slot * 2] = ids[slot * 2 + 1] = v;
    lc[slot * 2] = lc[slot * 2 + 1] = log2floor(tipCount[v]);
  }
  const ref = new Int32Array(G * 2);
  for (let i = 0; i < G; i++) {
    ref[i * 2] = seg[i * 4 + 1];
    ref[i * 2 + 1] = seg[i * 4 + 3];
  }
  return { seg, ref, ids, lc, count: G, cellStart: counts, minY, maxY };
}

// Sets the rows of the vertices of a collapse-independent geometry (see buildRefGeometry()) from a layout: the segment
// ends of nodes that are not drawn get HIDDEN_Y, which places the segment outside any view, and the range of rows of
// every cell is taken again for culling.
export const HIDDEN_Y = 1e18;

export function fillRows(g, lay) {
  const { y, hidden, collapsed } = lay;
  const N = y.length;
  const own = new Float32Array(N);
  const ext = new Float32Array(N);
  for (let v = 0; v < N; v++) {
    const shown = !hidden[v];
    own[v] = shown ? y[v] : HIDDEN_Y;
    ext[v] = shown && !collapsed[v] ? y[v] : HIDDEN_Y;
  }
  const fill = (seg, ref, cellStart, minY, maxY, rows) => {
    for (let c = 0; c < minY.length; c++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = cellStart[c], e = cellStart[c + 1]; i < e; i++) {
        const a = rows[ref[i * 2]];
        const b = rows[ref[i * 2 + 1]];
        seg[i * 4 + 1] = a;
        seg[i * 4 + 3] = b;
        if (a > HIDDEN_Y / 10 || b > HIDDEN_Y / 10) continue;
        if (a < lo) lo = a;
        if (b < lo) lo = b;
        if (a > hi) hi = a;
        if (b > hi) hi = b;
      }
      minY[c] = lo;
      maxY[c] = hi;
    }
  };
  fill(g.seg, g.ref, g.cellStart, g.minY, g.maxY, own);
  const h = g.ghost;
  fill(h.seg, h.ref, h.cellStart, h.minY, h.maxY, ext);
  g.rows = lay.rows;
  g.filledFor = lay;
}

export function highlightState(tree, lay, node, slanted = false, curvature = 0) {
  const { n, root, parent, tipLo, tipCount, intEnd, x } = tree;
  const { y, hidden } = lay;
  const none = { ranges: [0, 0, 0, 0], path: new Float32Array(0) };
  if (node < 0 || hidden[node]) return none;

  const ranges = node < n ? [node, node + 1, 0, 0] : [tipLo[node], tipLo[node] + tipCount[node], node, intEnd[node]];

  const curved = curvature > 0 && !slanted;
  const out = [];
  for (let u = node; u !== root && u >= 0; u = parent[u]) {
    const p = parent[u];
    if (slanted) {
      out.push(x[p], y[p], x[u], y[u]);
      continue;
    }
    const arc = curved ? curvedBranch(tree, lay, u, curvature, siblingGap(tree, lay, u)) : null;
    if (!arc) {
      out.push(x[p], y[u], x[u], y[u], x[p], y[u], x[p], y[p]);
      continue;
    }
    out.push(x[p], y[p], arc[0], arc[1]);
    for (let i = 0; i + 3 < arc.length; i += 2) out.push(arc[i], arc[i + 1], arc[i + 2], arc[i + 3]);
    const last = arc.length;
    if (x[u] - arc[last - 2] > CURVE_EPS) out.push(arc[last - 2], arc[last - 1], x[u], y[u]);
  }
  return { ranges, path: Float32Array.from(out) };
}

function siblingGap(tree, lay, v) {
  const gaps = {};
  sideGaps(tree, lay, tree.parent[v], gaps);
  return gaps[v] ?? 0;
}

export const lodMinLevel = (scale, lod) => (lod ? Math.max(0, Math.floor(-Math.log2(scale)) - 1) : 0);

export function collapsedNodes(tree, lay) {
  const out = [];
  for (let v = tree.n; v < tree.N; v++) if (lay.collapsed[v] && !lay.hidden[v]) out.push(v);
  return Int32Array.from(out);
}

export const WEDGE_MODES = ["max", "min", "mixed"];

export function wedgeTriangle(tree, lay, v, view, mode) {
  const top = lay.start[v];
  let y0 = top;
  let y1 = top + lay.alloc[v] - 1;
  const minH = 3 / view.sy;
  if (y1 - y0 < minH) {
    const mid = (y0 + y1) / 2;
    y0 = mid - minH / 2;
    y1 = mid + minH / 2;
  }
  const ax = tree.x[v];
  const minW = 2 / view.sx;
  const far = Math.max(tree.maxX[v], ax + minW);
  const near = Math.max(tree.minX[v], ax + minW);
  const ay = lay.y[v];
  if (mode === "min") return [ax, ay, near, y0, near, y1];
  if (mode === "mixed") return [ax, ay, near, y1, far, y0];
  return [ax, ay, far, y0, far, y1];
}

export function wedgeVertices(tree, lay, nodes, view, minLevel, mode) {
  const { tipCount, parent } = tree;
  const lo = view.cy - view.h / 2 / view.sy - 1;
  const hi = view.cy + view.h / 2 / view.sy + 1;
  const fill = new Float32Array(nodes.length * 6);
  const edge = new Float32Array(nodes.length * 12);
  const ids = new Int32Array(nodes.length);
  let m = 0;
  for (let i = 0; i < nodes.length; i++) {
    const v = nodes[i];
    if (lay.start[v] > hi || lay.start[v] + lay.alloc[v] < lo) continue;
    if (minLevel > 0 && log2floor(tipCount[parent[v]]) < minLevel) continue;
    const t = wedgeTriangle(tree, lay, v, view, mode);
    fill.set(t, m * 6);
    edge.set([t[0], t[1], t[2], t[3], t[2], t[3], t[4], t[5], t[4], t[5], t[0], t[1]], m * 12);
    ids[m] = v;
    m++;
  }
  return { fill: fill.subarray(0, m * 6), edge: edge.subarray(0, m * 12), ids: ids.subarray(0, m), count: m };
}

export function wedgeHit(tree, lay, nodes, view, px, py, mode) {
  const toPx = (wx, wy) => [view.screenX(wx), view.screenY(wy)];
  let best = -1;
  for (let i = 0; i < nodes.length; i++) {
    const v = nodes[i];
    if (lay.start[v] > view.cy + view.h / view.sy || lay.start[v] + lay.alloc[v] < view.cy - view.h / view.sy) continue;
    const t = wedgeTriangle(tree, lay, v, view, mode);
    const [ax, ay] = toPx(t[0], t[1]);
    const [bx, by] = toPx(t[2], t[3]);
    const [cx, cy] = toPx(t[4], t[5]);
    const d = (x1, y1, x2, y2) => (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2);
    const d1 = d(ax, ay, bx, by);
    const d2 = d(bx, by, cx, cy);
    const d3 = d(cx, cy, ax, ay);
    const inside = !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    if (inside || Math.hypot(px - ax, py - ay) < 6) best = v;
  }
  return best;
}
