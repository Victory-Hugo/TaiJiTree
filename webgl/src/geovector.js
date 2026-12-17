// Drawing of imported vector data (points, lines, polygons) in a map panel: the geometry is projected once per
// projection and central meridian (cutting what crosses the edge of the map), and drawn from the projected arrays with
// features outside the view skipped and vertices closer than a tolerance (in pixels) merged. The imported data itself is
// never changed; the tolerance only decides how many of its vertices a frame uses.
import { PROJECTIONS, shapePoints, shiftRing, wrapLon } from "./map.js";

class Grow {
  constructor(n = 1024) {
    this.a = new Float64Array(n);
    this.n = 0;
  }
  push(x, y) {
    if (this.n + 2 > this.a.length) {
      const b = new Float64Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = x;
    this.a[this.n++] = y;
  }
  done() {
    return this.a.slice(0, this.n);
  }
}

// Pieces of a polyline cut where it crosses the edge of the map (±180° around the central meridian).
export function splitLine(r, lon0) {
  const pieces = [];
  let cur = [];
  let prevX = null;
  let prevY = null;
  for (let i = 0; i < r.length; i += 2) {
    const x = wrapLon(r[i], lon0);
    const y = r[i + 1];
    if (prevX !== null && Math.abs(x - prevX) > 180) {
      // Crossing the edge: finish at the edge on the side the line left, restart on the other side.
      const edgeOut = prevX > 0 ? 180 : -180;
      const edgeIn = -edgeOut;
      const dx = x + (prevX > 0 ? 360 : -360) - prevX;
      const t = dx === 0 ? 0 : (edgeOut - prevX) / dx;
      const ye = prevY + (y - prevY) * t;
      cur.push(edgeOut, ye);
      pieces.push(cur);
      cur = [edgeIn, ye];
    }
    cur.push(x, y);
    prevX = x;
    prevY = y;
  }
  if (cur.length >= 4) pieces.push(cur);
  return pieces.filter((p) => p.length >= 4).map((p) => Float64Array.from(p));
}

// Projected copy of vector data: { rings: { xy, start, feat }, box } (ring k covers vertices start[k]..start[k+1] of xy;
// feat[k] is its feature; box[4f..] the projected extent of feature f).
export function projectVector(data, projection, lon0 = 0) {
  const f = PROJECTIONS[projection];
  const xy = new Grow(Math.max(1024, data.xy.length));
  const start = [];
  const feat = [];
  const box = new Float64Array(4 * data.n).fill(NaN);
  const put = (feature, lonlat) => {
    start.push(xy.n / 2);
    feat.push(feature);
    for (let i = 0; i < lonlat.length; i += 2) {
      const p = f(lonlat[i], lonlat[i + 1]);
      xy.push(p[0], p[1]);
    }
  };
  for (let i = 0; i < data.n; i++) {
    const fb = data.featBox.subarray(4 * i, 4 * i + 4);
    if (!(fb[0] === fb[0])) continue;
    const inside = fb[0] >= lon0 - 180 && fb[2] <= lon0 + 180;
    for (let k = data.featPart[i]; k < data.featPart[i + 1]; k++) {
      const a = data.partStart[k];
      const b = data.partStart[k + 1];
      if (b <= a) continue;
      const r = data.xy.subarray(2 * a, 2 * b);
      if (data.geometry === "point") {
        put(i, Float64Array.of(wrapLon(r[0], lon0), r[1]));
      } else if (inside) {
        const s = new Float64Array(r.length);
        for (let j = 0; j < r.length; j += 2) (s[j] = r[j] - lon0), (s[j + 1] = r[j + 1]);
        put(i, s);
      } else if (data.geometry === "polygon") {
        for (const piece of shiftRing(r, lon0, true)) put(i, piece);
      } else {
        for (const piece of splitLine(r, lon0)) put(i, piece);
      }
    }
  }
  const out = { xy: xy.done(), start: Uint32Array.from([...start, xy.n / 2]), feat: Uint32Array.from(feat) };
  // Projected extent per feature.
  for (let k = 0; k < out.feat.length; k++) {
    const i = out.feat[k];
    for (let j = out.start[k]; j < out.start[k + 1]; j++) {
      const x = out.xy[2 * j], y = out.xy[2 * j + 1];
      if (!(box[4 * i] <= x)) box[4 * i] = x;
      if (!(box[4 * i + 1] <= y)) box[4 * i + 1] = y;
      if (!(box[4 * i + 2] >= x)) box[4 * i + 2] = x;
      if (!(box[4 * i + 3] >= y)) box[4 * i + 3] = y;
    }
  }
  return { rings: out, box, n: data.n, geometry: data.geometry };
}

// Draws the projected features that fall in the view. `colors` gives each feature's CSS fill colour (null: not drawn)
// or is null for one `st.fill`; `tol` is the vertex merge distance in pixels, and features smaller than it in both
// directions are left out of the frame.
export function drawVector(ctx, pv, view, st, colors, tol) {
  const { rings, box } = pv;
  const { cx, cy, s, w, h } = view;
  const X = (x) => (x - cx) * s + w / 2;
  const Y = (y) => h / 2 - (y - cy) * s;
  const geometry = pv.geometry;
  const groups = new Map();
  const shown = new Uint8Array(pv.n);
  // On screen (a coarse tolerance) a polygon smaller than a few pixels is drawn as its bounding box: its outline would
  // cover it anyway, and a frame of hundreds of thousands of features is then dominated by one call per feature.
  const tiny = geometry === "polygon" && tol >= 0.3 ? 3 : 0;
  // Likewise a screen of very many points: each is a triangle of the area of its circle.
  let dense = false;
  if (geometry === "point" && tol >= 0.3 && pv.n > 20000) {
    let inView = 0;
    for (let i = 0; i < pv.n; i++) {
      const px = X(box[4 * i]), py = Y(box[4 * i + 1]);
      if (px >= 0 && px <= w && py >= 0 && py <= h) inView++;
    }
    dense = inView > 20000;
  }
  const specks = new Map();
  for (let i = 0; i < pv.n; i++) {
    const x0 = X(box[4 * i]), x1 = X(box[4 * i + 2]);
    const y1 = Y(box[4 * i + 1]), y0 = Y(box[4 * i + 3]);
    if (!(x0 === x0) || x1 < -2 || x0 > w + 2 || y1 < -2 || y0 > h + 2) continue;
    if (geometry !== "point" && x1 - x0 < tol && y1 - y0 < tol) continue;
    const color = colors ? colors[i] : st.fill;
    if (color == null) continue;
    if (dense) {
      const R = (st.radius ?? 3) * 2.5;
      let sp = specks.get(color);
      if (!sp) specks.set(color, (sp = []));
      sp.push(x0 - R / 2, y0 - R / 2, R / 1.414, R / 1.414);
      continue;
    }
    if (tiny && x1 - x0 < tiny && y1 - y0 < tiny) {
      let sp = specks.get(color);
      if (!sp) specks.set(color, (sp = []));
      sp.push(x0, y0, Math.max(x1 - x0, 1), Math.max(y1 - y0, 1));
      continue;
    }
    shown[i] = 1;
    let g = groups.get(color);
    if (!g) groups.set(color, (g = []));
    g.push(i);
  }
  for (const [color, r] of specks) {
    ctx.beginPath();
    // A speck is a triangle of the area of its box: a path of many rect() calls takes quadratic time in the browser, and
    // one fillRect() per speck is four times slower than this.
    for (let k = 0; k < r.length; k += 4) {
      const x = r[k], y = r[k + 1];
      ctx.moveTo(x, y);
      ctx.lineTo(x + r[k + 2] * 1.414, y);
      ctx.lineTo(x, y + r[k + 3] * 1.414);
    }
    ctx.fillStyle = color;
    ctx.fill();
  }
  const byFeature = new Map();
  for (let k = 0; k < rings.feat.length; k++) {
    const i = rings.feat[k];
    if (!shown[i]) continue;
    const l = byFeature.get(i);
    if (l) l.push(k);
    else byFeature.set(i, [k]);
  }
  const radius = st.radius ?? 3;
  const steps = Math.min(48, Math.max(6, Math.ceil(radius * 2.5)));
  const tol2 = tol * tol;
  const trace = (list) => {
    for (const i of list) {
      for (const k of byFeature.get(i) ?? []) {
        const a = rings.start[k];
        const b = rings.start[k + 1];
        if (geometry === "point") {
          const px = X(rings.xy[2 * a]);
          const py = Y(rings.xy[2 * a + 1]);
          if (px < -radius || px > w + radius || py < -radius || py > h + radius) continue;
          const pts = shapePoints(st.shape, px, py, radius);
          // Rings are closed by a line to their first vertex: closePath() on a path of thousands of rings is the slowest
          // call of a frame in the browser's canvas.
          if (pts) {
            ctx.moveTo(pts[0], pts[1]);
            for (let j = 2; j < pts.length; j += 2) ctx.lineTo(pts[j], pts[j + 1]);
            ctx.lineTo(pts[0], pts[1]);
          } else {
            ctx.moveTo(px, py - radius);
            for (let j = 1; j < steps; j++) ctx.lineTo(px + radius * Math.sin((2 * Math.PI * j) / steps), py - radius * Math.cos((2 * Math.PI * j) / steps));
            ctx.lineTo(px, py - radius);
          }
          continue;
        }
        let lx = 0, ly = 0, fx = 0, fy = 0;
        for (let j = a; j < b; j++) {
          const px = X(rings.xy[2 * j]);
          const py = Y(rings.xy[2 * j + 1]);
          if (j > a) {
            const dx = px - lx, dy = py - ly;
            if (j < b - 1 && dx * dx + dy * dy < tol2) continue;
            ctx.lineTo(px, py);
          } else {
            ctx.moveTo(px, py);
            fx = px;
            fy = py;
          }
          lx = px;
          ly = py;
        }
        if (geometry === "polygon" && (lx !== fx || ly !== fy)) ctx.lineTo(fx, fy);
      }
    }
  };
  for (const [color, list] of groups) {
    ctx.beginPath();
    trace(list);
    if (geometry === "line") {
      ctx.lineWidth = st.lineWidth;
      ctx.strokeStyle = color;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();
      continue;
    }
    ctx.fillStyle = color;
    ctx.fill();
    if (st.lineWidth > 0) {
      ctx.lineWidth = st.lineWidth;
      ctx.strokeStyle = st.border;
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }
}
