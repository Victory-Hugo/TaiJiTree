export const PT_PX = 96 / 72;
export const GG_PT = 72.27 / 25.4;

export const SHAPES = { 16: "dot", 1: "open_circle", 17: "triangle", 2: "open_triangle", 15: "square", 0: "open_square", 3: "plus", 4: "cross" };
export const SHAPE_CODES = Object.keys(SHAPES).map(Number);

export const MIN_LABEL_PX = 6;
export const MAX_LABEL_STEP = 32;
export const MAX_LABELS = 3000;

export function labelPx(s, spacing = Infinity) {
  if (s.fontsize !== "auto") return s.fontsize * PT_PX;
  return Math.min(7 * PT_PX, Math.max(MIN_LABEL_PX, spacing - 1));
}

export function labelLayout(s, spacing) {
  const auto = s.fontsize === "auto";
  if (auto && spacing >= MIN_LABEL_PX) return { size: labelPx(s, spacing), step: 1 };
  const size = labelPx(s);
  const need = auto ? size + 1 : size * 0.8;
  const step = spacing >= need ? 1 : 2 ** Math.ceil(Math.log2(need / spacing));
  return step <= MAX_LABEL_STEP ? { size, step } : null;
}

export function pointPx(s, spacing) {
  const ref = (s.size === "auto" ? 2 : s.size) * GG_PT * PT_PX;
  return s.size === "auto" ? Math.min(ref, Math.max(1.5, spacing * 0.8)) : ref;
}

export function colorOf(s, v) {
  const c = s.mapped && s.rgba ? s.rgba.subarray(v * 4, v * 4 + 4) : s.colorRgba;
  return `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255 * (s.alpha ?? 1)})`;
}

export function pointGroup(scene, tree, lay, s, internal, only = null, owner = null) {
  const { n, N } = tree;
  const c = scene.coords;
  const ids = [];
  if (only) ids.push(...only.filter((v) => !lay.hidden[v]));
  else {
    for (let v = internal ? n : 0, e = internal ? N : n; v < e; v++) {
      if (!lay.hidden[v]) ids.push(v);
    }
  }
  const pos = new Float32Array(ids.length * 2);
  const rgba = new Uint8Array(ids.length * 4);
  ids.forEach((v, i) => {
    pos[i * 2] = c.x[v];
    pos[i * 2 + 1] = c.y[v];
    rgba.set(s.mapped && s.rgba ? s.rgba.subarray(v * 4, v * 4 + 4) : s.colorRgba, i * 4);
  });
  return { pos, rgba, count: ids.length, shape: SHAPE_CODES.includes(s.shape) ? s.shape : 16, style: s, px: 0, owner };
}
