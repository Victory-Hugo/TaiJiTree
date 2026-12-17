import { curvePoints } from "./xspline.js";

const POLAR = ["fan", "circular", "radial", "inward_circular"];
export const LINK_DEFAULTS = { curve: 0.5, smooth: 1, direction: "auto", linewidth: 0.5, alpha: 1, linetype: "solid" };
export const isPolar = (name) => POLAR.includes(name);

// R's coordinate system of the layout table (tip rows from 1, the dendrogram's tip axis on x, the polar layouts
// with y pointing up), and the mapping from and to the engine's world coordinates.
function rSpace(scene, tree, lay) {
  const rmax = tree.maxX[tree.root];
  // The scene may be the layout's own picture or its transposition (see orient.js); R's coordinates are the layout's own.
  if (scene.name === "rectangular" || scene.name === "slanted") return { iso: false, toR: (u) => [tree.x[u], lay.y[u] + 1], fromR: scene.swap ? (x, y) => [y - 1, x] : (x, y) => [x, y - 1] };
  if (scene.name === "dendrogram") return { iso: false, toR: (u) => [lay.y[u] + 1, rmax - tree.x[u]], fromR: scene.swap ? (x, y) => [x - 1, rmax - y] : (x, y) => [rmax - y, x - 1] };
  const c = scene.coords;
  return { iso: true, toR: (u) => [c.x[u], -c.y[u]], fromR: (x, y) => [x, -y] };
}

// link_curvature(): in the polar layouts the bow direction follows the chord's side relative to the centre.
function curvatureOf(chord, curve, direction) {
  const [x, y, xe, ye] = chord;
  const cross = (xe - x) * (-(y + ye) / 2) - (ye - y) * (-(x + xe) / 2);
  const toward = cross > 0 ? -1 : 1;
  return Math.abs(curve) * (direction === "outward" ? -toward : toward);
}

// Polylines (world coordinates) of the links of one layer, as geom_curve draws them in a square panel: curves are
// built where the panel is, so in the linear layouts the axes are scaled to the extent of the visible nodes.
export function linkPaths(scene, tree, lay, p) {
  const sp = rSpace(scene, tree, lay);
  const polar = isPolar(scene.name);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  if (!sp.iso) {
    for (let u = 0; u < tree.N; u++) {
      if (lay.hidden[u]) continue;
      const [x, y] = sp.toR(u);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  const sx = sp.iso ? 1 : (x1 - x0 || 1) / (p.aspect ?? 1);
  const sy = sp.iso ? 1 : y1 - y0 || 1;
  const paths = [];
  for (const [a, b] of p.pairs) {
    if (a < 0 || b < 0 || a >= tree.N || b >= tree.N || lay.hidden[a] || lay.hidden[b] || a === b) continue;
    const [ax, ay] = sp.toR(a);
    const [bx, by] = sp.toR(b);
    const chord = [(ax - x0) / sx, (ay - y0) / sy, (bx - x0) / sx, (by - y0) / sy];
    if (sp.iso) chord.splice(0, 4, ax, ay, bx, by);
    const curvature = polar ? curvatureOf(chord, p.curve, p.direction === "auto" ? "inward" : p.direction) : p.curve;
    const pts = curvePoints(chord[0], chord[1], chord[2], chord[3], curvature, p.smooth);
    const world = new Float64Array(pts.length);
    for (let i = 0; i < pts.length; i += 2) {
      const [wx, wy] = sp.fromR(sp.iso ? pts[i] : pts[i] * sx + x0, sp.iso ? pts[i + 1] : pts[i + 1] * sy + y0);
      world[i] = wx;
      world[i + 1] = wy;
    }
    paths.push(world);
  }
  return paths;
}
