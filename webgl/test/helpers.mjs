import { generate, treeTypes } from "../tools/trees.mjs";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { buildGeometry } from "../src/geometry.js";
import { buildPickIndex } from "../src/picking.js";
import { View } from "../src/view.js";

export const types = treeTypes;

export function build(type, n, seed = 1) {
  const tree = parseNewick(generate(type, n, seed));
  const collapsed = new Uint8Array(tree.N);
  const lay = layoutY(tree, collapsed);
  return { tree, collapsed, lay };
}

export function geometryOf(tree, lay) {
  return buildGeometry(tree, lay);
}

export function indexOf(tree, lay) {
  return buildPickIndex(tree, lay);
}

export function makeView(w, h, sx, sy, cx, cy) {
  const v = new View();
  v.resize(w, h);
  Object.assign(v, { sx, sy, cx, cy });
  return v;
}

export function ancestors(tree, v) {
  const out = [];
  for (let u = tree.parent[v]; u >= 0; u = tree.parent[u]) out.push(u);
  return out;
}

export function childrenOf(tree, v) {
  const out = [];
  for (let c = tree.firstChild[v]; c >= 0; c = tree.nextSibling[c]) out.push(c);
  return out;
}

export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
