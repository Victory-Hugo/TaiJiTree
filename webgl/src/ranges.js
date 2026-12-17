// Layouts with the distance from the root as a coordinate; the unrooted ones (ape) have none.
export const RANGE_LAYOUTS = ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular"];

// Why a node_range layer cannot be drawn, as an i18n key, or null. Intervals are in the units of the tree's own
// branch lengths, so another branch-length mode (cladogram, fixed) has no matching axis.
export const rangeUnavailable = (layout, branchMode) => (!RANGE_LAYOUTS.includes(layout) ? "range.layoutHint" : branchMode && branchMode.mode !== "tree" ? "range.branchHint" : null);

// World position of distance `d` from the root for node `u` in the scene's own projection; a radius below zero (an
// interval reaching past the root) is cut at the centre.
function atDistance(scene, lay, u, d) {
  if (scene.swap) return [lay.y[u], d];
  if (!scene.iso) return [d, lay.y[u]];
  const rho = Math.max(0, scene.rin ? scene.rin - d : d);
  const phi = scene.coords.phi[u];
  return [rho * Math.cos(phi), rho * Math.sin(phi)];
}

// Nodes of a node_range layer with a usable interval (add_node_range drops the others), with their bounds and
// the value that is anchored at the node ("auto" is the interval midpoint).
export function rangeTargets(tree, lay, meta, p) {
  const col = meta?.columns.get(p.range);
  const out = { nodes: [], lower: [], upper: [], center: [] };
  if (col?.kind !== "range") return out;
  const anchor = p.center !== "auto" ? meta.columns.get(p.center) : null;
  for (let u = 0; u < tree.N; u++) {
    if (lay.hidden[u]) continue;
    const lo = col.lo[u];
    const hi = col.hi[u];
    const mid = anchor?.kind === "num" ? anchor.num[u] : (lo + hi) / 2;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || !Number.isFinite(mid)) continue;
    out.nodes.push(u);
    out.lower.push(lo);
    out.upper.push(hi);
    out.center.push(mid);
  }
  return out;
}

// Line segments (world coordinates) of one node_range layer, grouped by colour: the interval is anchored so that its
// centre lies at the node's distance from the root, the lower bound farther from the root. The end points are
// projected from their distances, so a radial layout puts the bar on the node's radius.
export function nodeRangeDraws(scene, tree, lay, meta, layer, widthPx, branchMode = null) {
  const p = layer.params;
  if (rangeUnavailable(scene.name, branchMode)) return [];
  const t = rangeTargets(tree, lay, meta, p);
  const groups = new Map();
  t.nodes.forEach((u, i) => {
    const rgba = p.mapped && p.rgba ? p.rgba.subarray(u * 4, u * 4 + 4) : p.colorRgba;
    const key = rgba.join(",");
    if (!groups.has(key)) groups.set(key, { rgba, verts: [] });
    const d = tree.x[u];
    groups.get(key).verts.push(...atDistance(scene, lay, u, t.center[i] + d - t.lower[i]), ...atDistance(scene, lay, u, t.center[i] + d - t.upper[i]));
  });
  return [...groups.values()].map((g) => ({ lines: true, verts: Float32Array.from(g.verts), color: [g.rgba[0] / 255, g.rgba[1] / 255, g.rgba[2] / 255, (g.rgba[3] / 255) * p.alpha], width: widthPx }));
}
