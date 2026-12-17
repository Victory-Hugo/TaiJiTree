// Ridgelines: sides, gradients and shading, as R/add_extra_ridge.R. The normalised density w (0..1) of a tip is drawn
// as an offset w * H from its baseline along the tip direction, H = height * slot width; a side multiplies the offset of
// the lower and the upper contour. The shade at t in [0, 1] blends the colour towards white by RIDGE_LIGHT * (1 - t).
export const RIDGE_SIDES = { positive: [0, 1], negative: [-1, 0], both: [-0.5, 0.5] };
export const RIDGE_GRADIENTS = ["none", "value", "density"];
export const RIDGE_PLACEMENTS = ["auto", "track", "panel"];
export const RIDGE_LIGHT = 0.6;
export const RIDGE_POINTS = { min: 2, max: 4096 };

export function ridgeShade(c, t) {
  const k = RIDGE_LIGHT * (1 - Math.min(1, Math.max(0, t)));
  return [0, 1, 2].map((i) => Math.round(c[i] + (255 - c[i]) * k)).concat(c.length > 3 ? [c[3]] : []);
}
