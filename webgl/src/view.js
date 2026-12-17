export function transposed(view) {
  const t = new View();
  Object.assign(t, { cx: view.cy, cy: view.cx, sx: view.sy, sy: view.sx, w: view.h, h: view.w, flip: view.flipX, flipX: view.flip });
  return t;
}

const UNIT_IN = { mm: 1 / 25.4, cm: 1 / 2.54, in: 1 };

// The plotting area's size set in the settings, in CSS px (1/96 in); null unless both sides are set.
export function figurePx(figure) {
  if (!figure?.width || !figure?.height) return null;
  const k = 96 * (UNIT_IN[figure.unit] ?? UNIT_IN.mm);
  return { w: figure.width * k, h: figure.height * k };
}

export class View {
  constructor() {
    this.cx = 0;
    this.cy = 0;
    this.sx = 1;
    this.sy = 1;
    this.w = 1;
    this.h = 1;
    this.flip = false;
    this.flipX = false;
    this.aspect = null;
  }

  // The part of the canvas the fitted tree uses: the whole canvas, or the largest centred box of `aspect` (width / height).
  region() {
    if (!this.aspect) return { w: this.w, h: this.h };
    return this.w / this.h > this.aspect ? { w: this.h * this.aspect, h: this.h } : { w: this.w, h: this.w / this.aspect };
  }

  // The figure box in canvas coordinates: the centred region when the plotting area has a fixed shape, else the canvas.
  frame() {
    const r = this.region();
    return { x: (this.w - r.w) / 2, y: (this.h - r.h) / 2, w: r.w, h: r.h };
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
  }

  // Edge margin and room for tip labels: fixed pixels, shrunk in proportion once the region is too small to hold them.
  fitMargins(r) {
    return { margin: Math.min(40, 0.15 * Math.min(r.w, r.h)), labels: Math.min(120, 0.45 * r.w) };
  }

  fit(width, rows) {
    const r = this.region();
    const { margin, labels } = this.fitMargins(r);
    this.sx = Math.max(1e-6, (r.w - 2 * margin - labels) / Math.max(width, 1e-9));
    this.sy = Math.max(1e-6, (r.h - 2 * margin) / Math.max(rows, 1));
    this.cx = (r.w / 2 - margin) / this.sx;
    this.cy = rows / 2;
  }

  fitBox(width, height, mx, my) {
    const r = this.region();
    const { margin } = this.fitMargins(r);
    this.sx = this.sy = Math.max(1e-6, Math.min((r.w - 2 * margin) / Math.max(width, 1e-9), (r.h - 2 * margin) / Math.max(height, 1e-9)));
    this.cx = mx;
    this.cy = my;
  }

  screenX(wx) {
    const d = (wx - this.cx) * this.sx;
    return this.flipX ? this.w / 2 - d : this.w / 2 + d;
  }

  screenY(wy) {
    const d = (wy - this.cy) * this.sy;
    return this.flip ? this.h / 2 - d : this.h / 2 + d;
  }

  toWorld(px, py) {
    const dy = py - this.h / 2;
    const dx = px - this.w / 2;
    return {
      x: this.cx + (this.flipX ? -dx : dx) / this.sx,
      y: this.cy + (this.flip ? -dy : dy) / this.sy,
    };
  }

  pan(dx, dy) {
    this.cx -= (this.flipX ? -dx : dx) / this.sx;
    this.cy -= (this.flip ? -dy : dy) / this.sy;
  }

  zoomAt(px, py, fx, fy) {
    const before = this.toWorld(px, py);
    this.sx = Math.min(1e12, Math.max(1e-12, this.sx * fx));
    this.sy = Math.min(1e12, Math.max(1e-12, this.sy * fy));
    const after = this.toWorld(px, py);
    this.cx += before.x - after.x;
    this.cy += before.y - after.y;
  }
}
