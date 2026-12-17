import { buildGeometry, buildRefGeometry, MAX_REF_NODES, highlightState, collapsedNodes, wedgeTriangle, wedgeVertices, wedgeHit } from "./geometry.js";
import { buildPickIndex, pick, visibleTips } from "./picking.js";
import { createRadialScene, RADIAL_KINDS } from "./radial.js";
import { transposed } from "./view.js";
import { linearOrientation } from "./orient.js";
import { layoutY } from "./layout.js";

export const LAYOUTS = ["rectangular", "slanted", "dendrogram", ...RADIAL_KINDS];

function swapPairs(a) {
  for (let i = 0; i < a.length; i += 2) {
    const t = a[i];
    a[i] = a[i + 1];
    a[i + 1] = t;
  }
}

const RECT_KINDS = ["rectangular", "slanted", "dendrogram"];

function createRectScene(name, tree, lay, prebuilt, curvature = 0, orient = null, lazyIndex = false) {
  const slanted = name === "slanted";
  const o = linearOrientation(name, orient);
  const swap = o.swap;
  let t = performance.now();
  // Straight branches without curvature use geometry that does not depend on the collapsed clades (see
  // buildRefGeometry()); `prebuilt` of that kind is reused only for the tree and depths it was built from.
  const shared = !slanted && curvature === 0 && tree.N < MAX_REF_NODES;
  const built = !!prebuilt?.seg && (shared ? !!prebuilt.yref && prebuilt.source === tree && prebuilt.depth === tree.x : !prebuilt.yref && !(curvature > 0 && !slanted));
  const flags = (g) => {
    g.rows = lay.rows;
    if (swap) {
      g.swap = true;
      g.box = [0, 0, lay.rows, tree.maxX[tree.root]];
    } else {
      delete g.swap;
      delete g.box;
    }
    return g;
  };
  let gpu;
  if (built) gpu = prebuilt;
  else if (shared) gpu = buildRefGeometry(tree, lay.collapsed.indexOf(1) >= 0 ? layoutY(tree, new Uint8Array(tree.N)) : lay);
  else gpu = buildGeometry(tree, lay, slanted, curvature);
  flags(gpu);
  // Code that needs the segments with their rows (exports, tests) gets the layout's own geometry, built on first use.
  let classic = gpu.yref ? null : gpu;
  const tGeometry = built ? 0 : performance.now() - t;
  t = performance.now();
  // The pick index is only needed once the pointer is used; after an edit it is built on first use.
  let index = lazyIndex ? null : buildPickIndex(tree, lay);
  const indexOf = () => (index ??= buildPickIndex(tree, lay));
  const wedgeNodes = collapsedNodes(tree, lay);
  const tIndex = performance.now() - t;
  const dv = (view) => (swap ? transposed(view) : view);
  const scene = {
    name,
    iso: false,
    swap,
    flipY: o.flip,
    flipX: o.flipX,
    get geom() {
      return (classic ??= flags(buildGeometry(tree, lay, false, 0)));
    },
    gpuGeom: gpu,
    coords: swap ? { x: lay.y, y: tree.x } : { x: tree.x, y: lay.y },
    get index() {
      return index;
    },
    wedgeNodes,
    tGeometry,
    tIndex,
    pick: (view, px, py, radius) => (swap ? pick(indexOf(), tree, lay, transposed(view), py, px, radius) : pick(indexOf(), tree, lay, view, px, py, radius)),
    highlight(v) {
      const h = highlightState(tree, lay, v, slanted, curvature);
      if (swap) swapPairs(h.path);
      return h;
    },
    tipsInView: (view, limit) => visibleTips(indexOf(), tree, dv(view), limit),
    spacing: (view) => (swap ? view.sx : view.sy),
    point: (v) => (swap ? [lay.y[v], tree.x[v]] : [tree.x[v], lay.y[v]]),
    // outer: the outer edge of the outer annotation tracks (depth units), when there are any.
    fit(view, outer = 0) {
      const depth = Math.max(tree.maxX[tree.root], outer);
      if (!swap) return view.fit(depth, lay.rows);
      const tv = transposed(view);
      tv.aspect = view.aspect ? 1 / view.aspect : null;
      tv.fit(depth, lay.rows);
      Object.assign(view, { cx: tv.cy, cy: tv.cx, sx: tv.sy, sy: tv.sx });
    },
    tipLabel(v, view, align = false) {
      const d = align ? tree.maxX[tree.root] : tree.x[v];
      if (swap) {
        const down = !view.flip;
        return [view.screenX(lay.y[v]), view.screenY(d) + (down ? 4 : -4), down ? Math.PI / 2 : -Math.PI / 2, "left"];
      }
      const outward = !view.flipX;
      return [view.screenX(d) + (outward ? 4 : -4), view.screenY(lay.y[v]), 0, outward ? "left" : "right"];
    },
    wedgeVertices(view, minLevel, mode) {
      const w = wedgeVertices(tree, lay, wedgeNodes, dv(view), minLevel, mode);
      if (swap) {
        swapPairs(w.fill);
        swapPairs(w.edge);
      }
      return w;
    },
    wedgePolygon(v, mode) {
      if (!lay.collapsed[v] || lay.hidden[v]) return null;
      const t = Float32Array.from(wedgeTriangle(tree, lay, v, { sx: Infinity, sy: Infinity }, mode));
      if (swap) swapPairs(t);
      return t;
    },
    wedgeHit: (view, px, py, mode) => (swap ? wedgeHit(tree, lay, wedgeNodes, transposed(view), py, px, mode) : wedgeHit(tree, lay, wedgeNodes, view, px, py, mode)),
    wedgeLabels(view, mode) {
      const tv = dv(view);
      const out = [];
      for (const w of wedgeNodes) {
        const tri = wedgeTriangle(tree, lay, w, tv, mode);
        const right = Math.max(tri[2], tri[4]);
        if ((right - tri[0]) * tv.sx < 20 || Math.abs(tri[5] - tri[3]) * tv.sy < 8) continue;
        const py = tv.screenY((tri[3] + tri[5]) / 2);
        if (py < -10 || py > tv.h + 10) continue;
        const px = tv.screenX(right) + (tv.flipX ? (swap ? -11 : -19) : 5);
        out.push(swap ? [w, py, px] : [w, px, py]);
      }
      return out;
    },
  };
  return scene;
}

// Layouts whose branches have right-angled corners that adjust_branch_curvature() can round.
export const CURVATURE_LAYOUTS = ["rectangular", "dendrogram"];

export function createScene(name, tree, lay, prebuilt, openAngle, curvature = 0, orient = null, lazyIndex = false) {
  return RECT_KINDS.includes(name) ? createRectScene(name, tree, lay, prebuilt, CURVATURE_LAYOUTS.includes(name) ? curvature : 0, orient, lazyIndex) : createRadialScene(name, tree, lay, openAngle, orient, lazyIndex);
}
