// X-splines (Blanc and Schlick) and the control points of grid's curveGrob, as used by ggplot2::geom_curve.
// Ported from R's graphics engine (xspline.c) and grid's calcControlPoints(); coordinates are in any consistent
// unit (inches in grid), curvature > 0 bows to the right of the start -> end direction.

const fBlend = (num, den) => {
  const p = 2 * den * den;
  const u = num / den;
  const u2 = u * u;
  return u * u2 * (10 - p + (2 * p - 15) * u + (6 - p) * u2);
};
const gBlend = (u, q) => u * (q + u * (2 * q + u * (8 - 12 * q + u * (14 * q - 11 + u * (4 - 5 * q)))));
const hBlend = (u, q) => {
  const u2 = u * u;
  return u * (q + u * (2 * q + u2 * (-2 * q - u * q)));
};

// Blending weights of the four control points of one segment at parameter t, for shapes s1 (start) and s2 (end).
function weights(k, t, s1, s2) {
  const a = [0, 0, 0, 0];
  if (s1 < 0) {
    a[0] = hBlend(-t, -s1);
    a[2] = gBlend(t, -s1);
  } else {
    let tk = k + 1 + s1;
    a[0] = t + k + 1 < tk ? fBlend(t + k + 1 - tk, k - tk) : 0;
    tk = k + 1 - s1;
    a[2] = fBlend(t + k + 1 - tk, k + 2 - tk);
  }
  if (s2 < 0) {
    a[1] = gBlend(1 - t, -s2);
    a[3] = hBlend(t - 1, -s2);
  } else {
    let tk = k + 2 + s2;
    a[1] = fBlend(t + k + 1 - tk, k + 1 - tk);
    tk = k + 2 - s2;
    a[3] = t + k + 1 > tk ? fBlend(t + k + 1 - tk, k + 3 - tk) : 0;
  }
  return a;
}

function segment(out, k, px, py, s1, s2, steps) {
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const a = weights(k, t, s1, s2);
    const sum = a[0] + a[1] + a[2] + a[3];
    out.push((a[0] * px[0] + a[1] * px[1] + a[2] * px[2] + a[3] * px[3]) / sum, (a[0] * py[0] + a[1] * py[1] + a[2] * py[2] + a[3] * py[3]) / sum);
  }
}

// Open X-spline through control points with end points repeated (grid's xsplineGrob default); returns x, y pairs.
export function xspline(x, y, s, steps = 48) {
  const n = x.length;
  const out = [];
  const pick = (idx) => [idx.map((i) => x[i % n]), idx.map((i) => y[i % n]), idx.map((i) => s[i % n])];
  let [px, py, ps] = pick([0, 0, 1, n === 2 ? 1 : 2]);
  let k = 0;
  for (;; k++) {
    segment(out, k, px, py, ps[1], ps[2], steps);
    if (k + 3 >= n) break;
    [px, py, ps] = pick([k, k + 1, k + 2, k + 3]);
  }
  [px, py, ps] = pick([n - 3, n - 2, n - 1, n - 1]);
  segment(out, k, px, py, ps[1], ps[2], steps);
  out.push(px[3], py[3]);
  return out;
}

function origin(x1, y1, x2, y2, o) {
  const xm = (x1 + x2) / 2;
  const ym = (y1 + y2) / 2;
  const slope = (y2 - y1) / (x2 - x1);
  const oslope = -1 / slope;
  const tx = !Number.isFinite(slope) ? xm : xm + (o * (x2 - x1)) / 2;
  const ty = !Number.isFinite(slope) ? ym + (o * (y2 - y1)) / 2 : !Number.isFinite(oslope) ? ym : ym + (o * (y2 - y1)) / 2;
  return [xm + (ty - ym), ym - (tx - xm)];
}

// grid:::calcControlPoints() for angle = 90: `ncp` control points bowing the chord (x1, y1) -> (x2, y2).
export function controlPoints(x1, y1, x2, y2, curvature, ncp, angleDeg = 90) {
  const xm = (x1 + x2) / 2;
  const ym = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const angle = (angleDeg / 180) * Math.PI;
  const sina = Math.sin(angle);
  const cosa = Math.cos(angle);
  const cornerx = xm + (x1 - xm) * cosa - (y1 - ym) * sina;
  const cornery = ym + (y1 - ym) * cosa + (x1 - xm) * sina;
  const beta = -Math.atan((cornery - y1) / (cornerx - x1));
  const sinb = Math.sin(beta);
  const cosb = Math.cos(beta);
  let newx2 = x1 + dx * cosb - dy * sinb;
  const newy2 = y1 + dy * cosb + dx * sinb;
  const scalex = (newy2 - y1) / (newx2 - x1);
  const newx1 = x1 * scalex;
  newx2 *= scalex;
  const ratio = 2 * Math.sin(Math.atan(curvature)) ** 2;
  const o = curvature - curvature / ratio;
  const dir = curvature > 0 ? 1 : -1;
  const [ox, oy] = origin(newx1, y1, newx2, newy2, o);
  const maxtheta = Math.PI + Math.sign(o * dir) * 2 * Math.atan(Math.abs(o));
  const cx = [];
  const cy = [];
  const sinnb = Math.sin(-beta);
  const cosnb = Math.cos(-beta);
  for (let i = 1; i <= ncp; i++) {
    const theta = (dir * maxtheta * i) / (ncp + 1);
    const cpx = (ox + (newx1 - ox) * Math.cos(theta) - (y1 - oy) * Math.sin(theta)) / scalex;
    const cpy = oy + (y1 - oy) * Math.cos(theta) + (newx1 - ox) * Math.sin(theta);
    cx.push(x1 + (cpx - x1) * cosnb - (cpy - y1) * sinnb);
    cy.push(y1 + (cpy - y1) * cosnb + (cpx - x1) * sinnb);
  }
  return [cx, cy];
}

// The curve geom_curve(curvature, ncp) draws between two points, as a polyline (x, y pairs). A zero curvature, or an
// angle outside 1..179 degrees, is the straight chord.
export function curvePoints(x1, y1, x2, y2, curvature, ncp = 1, steps = 48) {
  if (curvature === 0 || (x1 === x2 && y1 === y2)) return [x1, y1, x2, y2];
  const [cx, cy] = controlPoints(x1, y1, x2, y2, curvature, ncp);
  return xspline([x1, ...cx, x2], [y1, ...cy, y2], [0, ...cx.map(() => 0.5), 0], steps);
}
