import { buildLayerGeometry } from "../src/annotations.js";
import { makeLayer, treeLayer } from "../src/layers.js";

export const hl = (node, params = {}, opts = {}) => makeLayer("highlight", { node, ...params }, opts);
export const lb = (nodes, label, params = {}, opts = {}) => makeLayer("clade_label", { nodes, label, ...params }, opts);

// Layers with the tree layer at `at` (default: bottom of the given list).
export const stack = (layers, at = 0) => [...layers.slice(0, at), treeLayer(), ...layers.slice(at)];

// Geometry of every highlight and clade-label layer, in layer order.
export function geometryOf(scene, tree, lay, layers, mode = "max") {
  const draws = [];
  const texts = [];
  const covered = new Set();
  for (const layer of layers) {
    const g = buildLayerGeometry(scene, tree, lay, layer, mode);
    if (!g) continue;
    for (const d of g.draws) draws.push({ ...d, owner: layer.id });
    texts.push(...g.texts);
    if (g.covered >= 0) covered.add(g.covered);
  }
  return { draws, texts, covered };
}
