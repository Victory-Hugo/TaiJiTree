import { labelOf } from "./model.js";

export const MIN_TIP_PX = 16;
const LOWER = new WeakMap();

// Lowercased tip labels, built once per tree; each query is then one linear scan with no layout or render work.
function lowered(tree) {
  let a = LOWER.get(tree);
  if (!a) {
    a = new Array(tree.n);
    for (let t = 0; t < tree.n; t++) a[t] = labelOf(tree, t).toLowerCase();
    LOWER.set(tree, a);
  }
  return a;
}

// Tips whose label contains `query` (case-insensitive), exact matches first, then prefix, then other, each in tip order.
export function searchTips(tree, query) {
  const q = query.trim().toLowerCase();
  if (!q) return new Int32Array(0);
  const names = lowered(tree);
  const exact = [];
  const prefix = [];
  const part = [];
  for (let t = 0; t < tree.n; t++) {
    const s = names[t];
    if (s.length < q.length) continue;
    if (s === q) exact.push(t);
    else {
      const i = s.indexOf(q);
      if (i === 0) prefix.push(t);
      else if (i > 0) part.push(t);
    }
  }
  return Int32Array.from([...exact, ...prefix, ...part]);
}

// Entries whose text contains `query` (case-insensitive), ranked like searchTips(): exact, prefix, other, each in entry order.
// `lowered`: the texts are already lowercase.
export function searchTexts(texts, query, lowered = false) {
  const q = query.trim().toLowerCase();
  if (!q) return new Int32Array(0);
  const exact = [];
  const prefix = [];
  const part = [];
  for (let k = 0; k < texts.length; k++) {
    const s = lowered ? texts[k] : texts[k].toLowerCase();
    if (s.length < q.length) continue;
    if (s === q) exact.push(k);
    else {
      const i = s.indexOf(q);
      if (i === 0) prefix.push(k);
      else if (i > 0) part.push(k);
    }
  }
  return Int32Array.from([...exact, ...prefix, ...part]);
}

export function exactCount(tree, hits, query) {
  const q = query.trim().toLowerCase();
  const names = lowered(tree);
  let k = 0;
  while (k < hits.length && names[hits[k]] === q) k++;
  return k;
}

export function ancestorsToExpand(tree, collapsed, v) {
  const out = [];
  for (let u = tree.parent[v]; u >= 0; u = tree.parent[u]) if (collapsed[u]) out.push(u);
  return out;
}

// View that centres node `v`; zooms in only when neighbouring tips would be closer than MIN_TIP_PX, never out.
export function focusView(scene, tree, lay, view, v) {
  const [x, y] = scene.point(v);
  const swap = !!scene.swap;
  const rowKey = swap ? "sx" : "sy";
  const depthKey = swap ? "sy" : "sx";
  // Row spacing near the node: around a tip itself, around the first tip of an internal node's clade.
  const r = v < tree.n ? v : tree.tipLo[v];
  const [rx, ry] = scene.point(r);
  let gap = Infinity;
  for (const u of [r - 1, r + 1]) {
    if (u < 0 || u >= tree.n || lay.hidden[u]) continue;
    const [ux, uy] = scene.point(u);
    const d = scene.iso ? Math.hypot(ux - rx, uy - ry) : Math.abs(swap ? ux - rx : uy - ry);
    if (d > 0 && d < gap) gap = d;
  }
  const cur = view[rowKey];
  const factor = Number.isFinite(gap) ? Math.max(1, MIN_TIP_PX / (gap * cur)) : 1;
  const to = { cx: x, cy: y, sx: view.sx, sy: view.sy };
  if (factor > 1) {
    if (scene.iso) {
      to.sx = view.sx * factor;
      to.sy = view.sy * factor;
    } else {
      to[rowKey] = cur * factor;
      const wide = (swap ? view.h : view.w) * 0.35;
      const branch = tree.branch[v];
      const grown = view[depthKey] * Math.sqrt(factor);
      to[depthKey] = Math.max(view[depthKey], branch > 0 ? Math.min(grown, wide / branch) : grown);
    }
  }
  return to;
}
