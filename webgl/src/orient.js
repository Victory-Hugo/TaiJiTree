// Whole-tree rotation and mirroring (adjust_tree_rotation()): a transformation of the finished picture on the screen. The
// rotation is clockwise in degrees, the mirror is applied afterwards in the screen frame ("horizontal" swaps left and
// right, "vertical" top and bottom). Nothing in the tree, the branch lengths or the node ids changes.
//
// The rectangular family (rectangular, slanted, dendrogram) is rotated in quarter turns: a scene is either the layout's
// own picture or its transposition (`swap`), plus flips of the two screen axes. The polar family and the unrooted layouts
// are rotated by any angle at the placement of the nodes (see radial.js).
export const MIRRORS = ["none", "horizontal", "vertical"];
export const ORIENT_DEFAULT = { angle: 0, mirror: "none" };
export const LINEAR_LAYOUTS = ["rectangular", "slanted", "dendrogram"];

export function normalizeOrient(orient) {
  const o = orient ?? {};
  const angle = Number(o.angle);
  return {
    angle: Number.isFinite(angle) ? ((angle % 360) + 360) % 360 : 0,
    mirror: MIRRORS.includes(o.mirror) ? o.mirror : "none",
  };
}

export const orientIsDefault = (o) => !o || ((o.angle ?? 0) % 360 === 0 && (o.mirror ?? "none") === "none");

// 2x2 matrices [a, b, c, d] on screen coordinates (x right, y down): (x, y) -> (a x + b y, c x + d y).
const mul = (p, q) => [p[0] * q[0] + p[1] * q[2], p[0] * q[1] + p[1] * q[3], p[2] * q[0] + p[3] * q[2], p[2] * q[1] + p[3] * q[3]];
const TURN = [0, -1, 1, 0];
const turns = (n) => (n === 0 ? [1, 0, 0, 1] : n === 1 ? TURN : n === 2 ? [-1, 0, 0, -1] : [0, 1, -1, 0]);
const MIRROR = { none: [1, 0, 0, 1], horizontal: [-1, 0, 0, 1], vertical: [1, 0, 0, -1] };

// How the scene of a rectangular-family layout is built for an orientation: `swap` (the transposed picture), `flipX`
// (screen x runs against the world x) and `flip` (the view's y flag: screen y runs against the world y, the rectangular
// picture's own default).
export function linearOrientation(layout, orient) {
  const o = normalizeOrient(orient);
  const quarter = Math.round(o.angle / 90) % 4;
  const own = layout === "dendrogram" ? TURN : [1, 0, 0, 1];
  const g = mul(mul(MIRROR[o.mirror], turns(quarter)), own);
  const swap = g[1] !== 0;
  const f = swap ? mul(g, turns(3)) : g;
  return { swap, flipX: f[0] < 0, flip: swap ? f[3] < 0 : f[3] >= 0 };
}

// Angle, hjust and vjust of a text after the flips of a scene (flips relative to the picture's own default, in screen
// terms): the text keeps reading left to right or bottom to top and its anchor is mirrored. `angle` is clockwise in radians.
export function flipPose(angle, hjust, vjust, fx, fy) {
  if (!fx && !fy) return { angle, hjust, vjust };
  const ux = (fx ? -1 : 1) * Math.cos(angle);
  const uy = (fy ? -1 : 1) * Math.sin(angle);
  let a = Math.atan2(uy, ux);
  let h = hjust;
  let v = fx !== fy ? 1 - vjust : vjust;
  if (Math.cos(a) < -1e-6) {
    a += Math.PI;
    if (a > Math.PI) a -= 2 * Math.PI;
    h = 1 - h;
    v = 1 - v;
  }
  return { angle: a, hjust: h, vjust: v };
}

// The flips of a rectangular-family scene relative to the picture's own default (see linearOrientation).
export const relativeFlips = (scene, view) => (scene.iso ? { fx: false, fy: false } : { fx: !!view.flipX, fy: !!view.flip !== !scene.swap });
