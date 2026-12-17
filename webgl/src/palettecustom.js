import { DEFAULT_CONTINUOUS, discreteColors, isLevelPalette, paletteColors, rgbaHex as hexOf } from "./colormap.js";
import { normalizeHex } from "./colorpicker.js";


// Colours of `levels` ([{label}]) under `palette` as a level palette {label: "#RRGGBB"}.
export function levelPaletteOf(palette, levels) {
  const labels = levels.map((l) => l.label);
  const out = Object.create(null);
  discreteColors(palette, labels.length, labels).forEach((c, i) => (out[labels[i]] = hexOf(c)));
  return out;
}

// Starting point of the editor: "new" begins from the default palette, "edit" from the palette in use. Colours already fixed in a
// level palette are kept in both modes, including those of levels that are not listed at the moment.
export function startPalette(mode, kind, palette, levels) {
  if (kind === "continuous") return (mode === "edit" ? paletteColors(palette, DEFAULT_CONTINUOUS) : DEFAULT_CONTINUOUS).map((c) => c.toUpperCase());
  const fixed = isLevelPalette(palette) ? palette : {};
  return { ...levelPaletteOf(mode === "edit" && !isLevelPalette(palette) ? palette : null, levels), ...fixed };
}

// Colour of a gradient inserted after stop i: the midpoint of its neighbours (a copy at either end).
export function insertStop(stops, i) {
  const a = stops[i];
  const b = stops[Math.min(i + 1, stops.length - 1)];
  const mid = [1, 3, 5].map((k) => Math.round((parseInt(a.slice(k, k + 2), 16) + parseInt(b.slice(k, k + 2), 16)) / 2));
  const hex = hexOf(mid);
  return [...stops.slice(0, i + 1), hex, ...stops.slice(i + 1)];
}

export function matchLevels(levels, query) {
  const q = query.trim().toLowerCase();
  return q ? levels.filter((l) => l.label.toLowerCase().includes(q)) : levels;
}

export const validHex = (text) => normalizeHex(text)?.toUpperCase() ?? null;
