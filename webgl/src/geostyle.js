// Colours of geographic layers: the fill of each vector feature (one colour, or by an attribute column) and the colour
// table of a raster layer, with the legends they give. Palettes are those of the other map layers (colormap.js).
import { NA_CATEGORY, categoryColors } from "./map.js";
import { DEFAULT_CONTINUOUS, discreteColors, paletteColors, rampAt, rampColors, rgbaHex as hexOf } from "./colormap.js";
import { parseColor } from "./vector.js";

const collator = new Intl.Collator("en");

export const cssColor = (hex, a = 1) => {
  const c = parseColor(hex) ?? [0, 0, 0, 1];
  return `rgba(${c[0]},${c[1]},${c[2]},${a * (c[3] ?? 1)})`;
};

const finite = (v) => typeof v === "number" && Number.isFinite(v);

// Category of each feature for a column: its text, "NA" when empty.
export function categoriesOf(column) {
  const of = (v) => (v == null || v === "" ? NA_CATEGORY : String(v));
  const values = column.values.map(of);
  const levels = [...new Set(values)].sort((a, b) => (a === NA_CATEGORY ? 1 : b === NA_CATEGORY ? -1 : collator.compare(a, b)));
  return { values, levels };
}

// { colors: per-feature CSS colour or null for one colour, legend } of a vector layer's style over its data.
export function vectorColors(data, style, title) {
  const col = style.colorBy === "none" ? null : data.columns.find((c) => c.name === style.field);
  if (!col) return { colors: null, legend: null, missingField: style.colorBy !== "none" ? style.field : null };
  if (style.colorBy === "category") {
    const { values, levels } = categoriesOf(col);
    const cols = categoryColors(levels, style.palette, style.naColor);
    return {
      colors: values.map((v) => cssColor(cols.get(v), style.alpha)),
      legend: { field: "color", title, kind: "discrete", items: levels.map((c) => ({ label: c, color: cols.get(c) })) },
    };
  }
  const nums = col.values.map((v) => (finite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : NaN));
  const fin = nums.filter(Number.isFinite);
  const lo = fin.length ? fin.reduce((a, b) => Math.min(a, b)) : NaN;
  const hi = fin.length ? fin.reduce((a, b) => Math.max(a, b)) : NaN;
  const ramp = rampColors(paletteColors(style.valuePalette, DEFAULT_CONTINUOUS), 256);
  const at = (v) => (Number.isFinite(v) ? hexOf(rampAt(ramp, hi > lo ? (v - lo) / (hi - lo) : 0.5)) : style.naColor);
  return {
    colors: nums.map((v) => cssColor(at(v), style.alpha)),
    legend: Number.isFinite(lo) ? { field: "color", title, kind: "continuous", lo, hi, ramp: rampColors(paletteColors(style.valuePalette, DEFAULT_CONTINUOUS), 64) } : null,
    numericField: fin.length > 0,
  };
}

// The request style of a raster layer for the reader (rasters.js worker) from the layer style and the source's metadata,
// with the problems found (a band the file lacks) and the legend. `mode` "auto" takes what the file suggests.
export function rasterRequestStyle(source, style, title) {
  const meta = source.meta;
  const issues = [];
  const suggest = meta?.suggest ?? { mode: "continuous", bands: [0] };
  let mode = style.mode === "auto" ? suggest.mode : style.mode;
  let bands = (style.bands ?? (mode === "rgb" ? (suggest.mode === "rgb" ? suggest.bands.map((b) => b + 1) : [1, 2, 3]) : suggest.mode === "rgb" ? [1] : suggest.bands.map((b) => b + 1))).map((b) => b - 1);
  if (mode === "rgb" && bands.length !== 3) bands = [0, 1, 2];
  if (mode !== "rgb") bands = [bands[0] ?? 0];
  const nb = meta?.bands ?? 1;
  if (mode === "rgb" && nb < 3) {
    issues.push({ code: "rgbBands", bands: nb });
    mode = "continuous";
    bands = [0];
  } else if (bands.some((b) => b < 0 || b >= nb)) {
    issues.push({ code: "bandMissing", bands: nb });
    bands = mode === "rgb" ? [0, 1, 2] : [0];
  }
  const stats = source.stats?.bands?.[bands[0]];
  const out = { mode, bands, range: style.range, opacity: style.alpha, resample: style.resample === "auto" ? (mode === "categorical" ? "nearest" : "bilinear") : style.resample, nodata: style.nodata ?? null };
  let legend = null;
  if (mode === "continuous") {
    const colors = paletteColors(style.valuePalette, DEFAULT_CONTINUOUS);
    const lut = new Uint8ClampedArray(256 * 4);
    rampColors(colors, 256).forEach((c, i) => lut.set(c, i * 4));
    out.lut = lut;
    const lo = style.range?.[0] ?? stats?.min;
    const hi = style.range?.[1] ?? stats?.max;
    if (Number.isFinite(lo) && Number.isFinite(hi)) legend = { field: "color", title, kind: "continuous", lo, hi, ramp: rampColors(colors, 64) };
  } else if (mode === "categorical") {
    const values = stats?.classes ?? [];
    const embedded = source.stats?.colorMap;
    const rgba = style.palette == null && embedded ? values.map((v) => embedded.find((c) => c[0] === v)?.slice(1) ?? [127, 127, 127, 255]) : discreteColors(style.palette, values.length, values.map(String));
    out.classes = values.map((v, i) => [v, rgba[i][0], rgba[i][1], rgba[i][2], 255]);
    out.other = [127, 127, 127, 255];
    if (values.length) legend = { field: "color", title, kind: "discrete", items: values.map((v, i) => ({ label: String(v), color: hexOf(rgba[i]) })) };
    else issues.push({ code: "noClasses" });
  }
  return { style: out, issues, legend };
}
