import GEO from "../../inst/extdata/naturalearth_countries110.json" with { type: "json" };
import CN from "../../inst/extdata/china_admin.json" with { type: "json" };
import { keyString } from "./table.js";
import { DEFAULT_CONTINUOUS, discreteColors, paletteColors, rampAt, rampColors, rgbaHex as hexOf } from "./colormap.js";

// Offline base map (Natural Earth 1:110m countries, public domain, with China, Taiwan included, drawn from the CN-A-2
// administrative map package; see inst/COPYRIGHTS), projections, extents and the site table of a map panel. Coordinates are degrees;
// projected coordinates have y pointing up.
export const COUNTRIES = GEO.countries.map((c) => ({ ...c, rings: c.rings.map((r) => Float64Array.from(r, (v) => v / GEO.scale)) }));
export const GEO_SOURCE = GEO.source;
const cn = (r) => Float64Array.from(r, (v) => v / CN.scale);
// China: national outline (filled even-odd), provinces (outlined), ten-dash line and undetermined boundary (lines).
export const CHINA = {
  nation: CN.nation.map(cn),
  provinces: CN.provinces.flatMap((p) => p.rings.map(cn)),
  tenDash: CN.tenDash.map(cn),
  undetermined: CN.undetermined.map(cn),
};
// Taiwan is part of China: an extent saved as Taiwan ("TWN") is China's.
export function normalizeExtent(extent) {
  return extent?.kind === "country" && extent.value === "TWN" ? { ...extent, value: "CHN" } : extent;
}

const RAD = Math.PI / 180;
const MERCATOR_LAT = 85;

export const PROJECTIONS = {
  equirectangular: (lon, lat) => [lon * RAD, lat * RAD],
  mercator: (lon, lat) => {
    const p = Math.max(-MERCATOR_LAT, Math.min(MERCATOR_LAT, lat)) * RAD;
    return [lon * RAD, Math.log(Math.tan(Math.PI / 4 + p / 2))];
  },
  // Equal Earth (Šavrič, Patterson & Jenny 2018), an equal-area pseudocylindrical projection, as in d3-geo.
  equal_earth: (lon, lat) => {
    const M = Math.sqrt(3) / 2;
    const l = Math.asin(M * Math.sin(lat * RAD));
    const l2 = l * l;
    const l6 = l2 * l2 * l2;
    return [(lon * RAD * Math.cos(l)) / (M * (1.340264 + 3 * -0.081106 * l2 + l6 * (7 * 0.000893 + 9 * 0.003796 * l2))), l * (1.340264 + -0.081106 * l2 + l6 * (0.000893 + 0.003796 * l2))];
  },
  // Natural Earth I (Šavrič et al. 2015), the polynomial form used by d3-geo.
  natural_earth: (lon, lat) => {
    const l = lon * RAD;
    const p = lat * RAD;
    const p2 = p * p;
    const p4 = p2 * p2;
    return [l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4))), p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)))];
  },
};
export const PROJECTION_NAMES = Object.keys(PROJECTIONS);

// Bounding boxes [lonMin, latMin, lonMax, latMax] of the continents as drawn; overseas territories do not stretch them.
export const CONTINENTS = {
  Africa: [-20, -37, 55, 38],
  Asia: [25, -12, 180, 78],
  Europe: [-25, 34, 45, 72],
  "North America": [-170, 7, -50, 84],
  "South America": [-82, -56, -34, 13],
  Oceania: [110, -48, 180, 0],
  Antarctica: [-180, -90, 180, -60],
};
export const WORLD = [-180, -90, 180, 90];

function ringBox(r) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < r.length; i += 2) {
    b[0] = Math.min(b[0], r[i]);
    b[1] = Math.min(b[1], r[i + 1]);
    b[2] = Math.max(b[2], r[i]);
    b[3] = Math.max(b[3], r[i + 1]);
  }
  return b;
}

// A country's box: its largest part and the parts near it (distant territories are left out); China's is that of the
// China layer, its islands and the whole ten-dash line.
export function countryBox(iso) {
  const c = COUNTRIES.find((x) => x.iso === iso);
  if (!c) return null;
  if (iso === "CHN") return [...CHINA.nation, ...CHINA.tenDash].map(ringBox).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  const boxes = c.rings.map(ringBox);
  const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
  const main = boxes.reduce((a, b) => (area(b) > area(a) ? b : a));
  const near = (b) => b[0] < main[2] + 15 && b[2] > main[0] - 15 && b[1] < main[3] + 15 && b[3] > main[1] - 15;
  return boxes.filter(near).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
}

export function checkBox(b) {
  return Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[0] >= -180 && b[2] <= 180 && b[1] >= -90 && b[3] <= 90 && b[0] < b[2] && b[1] < b[3];
}

// Box of an extent: { kind: "world" | "continent" | "country" | "custom", value }.
export function extentBox(extent, sites = [], lon0 = 0) {
  if (extent?.kind === "sites") return sitesBox(sites, lon0) ?? WORLD;
  const shift = (b) => {
    if (!lon0 || b === WORLD) return b;
    const x0 = wrapLon(b[0], lon0);
    const x1 = x0 + (b[2] - b[0]);
    return x1 <= 180 ? [x0, b[1], x1, b[3]] : [-180, b[1], 180, b[3]];
  };
  return shift(extentBoxAt0(extent));
}

function extentBoxAt0(extent) {
  if (extent?.kind === "continent") return CONTINENTS[extent.value] ?? WORLD;
  if (extent?.kind === "country") return countryBox(extent.value) ?? WORLD;
  if (extent?.kind === "custom" && checkBox(extent.value)) return extent.value;
  return WORLD;
}

// Projected bounds of a lon/lat box, sampled along its edges (meridians and parallels are curves in most projections).
export function projectedBox(box, projection) {
  const f = PROJECTIONS[projection] ?? PROJECTIONS.equirectangular;
  const out = [Infinity, Infinity, -Infinity, -Infinity];
  const N = 32;
  for (let i = 0; i <= N; i++) {
    const lon = box[0] + ((box[2] - box[0]) * i) / N;
    const lat = box[1] + ((box[3] - box[1]) * i) / N;
    for (const [a, b] of [[lon, box[1]], [lon, box[3]], [box[0], lat], [box[2], lat]]) {
      const [x, y] = f(a, b);
      out[0] = Math.min(out[0], x);
      out[1] = Math.min(out[1], y);
      out[2] = Math.max(out[2], x);
      out[3] = Math.max(out[3], y);
    }
  }
  return out;
}

// ---- Site tables ----
// How the rows of a table become sites (`mode`):
// raw:  sample count. One row per sample (site, longitude, latitude, optional sample id and category); each sample counts
//       once, a repeated sample id is counted once.
// long: sum of a column. One row per site and category; the `count` column of rows of the same site and category is summed.
// wide: sum of columns. One row per site; each chosen numeric column holds the count of the category named by the
//       column; rows of the same site are summed.
// A site's coordinates are those of its first row; other coordinates of the same site are reported. `value` is an
// optional numeric column summarised per site with `valueStat` (missing values left out).
// Categories are in a stable order: the levels of a factor column, else sorted (as R sorts factor levels), NA last;
// colours are matched by category value, never by the order of rows.

export const MAP_MODES = ["raw", "long", "wide"];
export const VALUE_STATS = ["mean", "sum", "max", "min"];
export const NA_CATEGORY = "NA";
const collator = new Intl.Collator("en");

const colOf = (table, name) => (name ? table.columns.find((c) => c.name === name) : null);
const num = (col, i) => {
  const v = col?.values[i];
  return typeof v === "number" ? v : v == null || v === "" ? NaN : Number(v);
};

export function statOf(values, stat = "mean") {
  if (!values.length) return NaN;
  if (stat === "sum") return values.reduce((a, b) => a + b, 0);
  if (stat === "max") return Math.max(...values);
  if (stat === "min") return Math.min(...values);
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function buildSites(table, spec) {
  const issues = { missingSite: [], badCoord: [], outOfRange: [], coordConflict: [], duplicateSample: [], missingCategory: [], badCount: [], summed: [], missingColumns: [] };
  const need = [spec.site, spec.lon, spec.lat];
  if (spec.mode === "long") need.push(spec.category, spec.count);
  if (spec.mode === "wide") need.push(...(spec.categories ?? []));
  if (spec.mode === "raw" && spec.sample) need.push(spec.sample);
  if (spec.mode === "raw" && spec.category) need.push(spec.category);
  if (spec.value) need.push(spec.value);
  for (const n of need) if (!n || !colOf(table, n)) issues.missingColumns.push(n ?? "");
  if (issues.missingColumns.length) return { sites: [], categories: [], issues, nrow: table.nrow, used: 0 };
  const site = colOf(table, spec.site);
  const lon = colOf(table, spec.lon);
  const lat = colOf(table, spec.lat);
  const cat = colOf(table, spec.category);
  const cnt = colOf(table, spec.count);
  const sample = colOf(table, spec.sample);
  const value = colOf(table, spec.value);
  const byId = new Map();
  const sites = [];
  const catSeen = new Set();
  const samples = new Set();
  const pairSeen = new Set();
  let used = 0;
  const add = (s, c, k) => {
    catSeen.add(c);
    s.counts.set(c, (s.counts.get(c) ?? 0) + k);
    s.n += k;
  };
  for (let i = 0; i < table.nrow; i++) {
    const row = i + 1;
    const id = keyString(site.type, site.values[i]);
    if (id == null || id === "") {
      issues.missingSite.push(row);
      continue;
    }
    const x = num(lon, i);
    const y = num(lat, i);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      issues.badCoord.push(row);
      continue;
    }
    if (x < -180 || x > 180 || y < -90 || y > 90) {
      issues.outOfRange.push(row);
      continue;
    }
    let s = byId.get(id);
    if (!s) {
      s = { id, lon: x, lat: y, n: 0, counts: new Map(), values: [], value: NaN, rows: [] };
      byId.set(id, s);
      sites.push(s);
    } else if (s.lon !== x || s.lat !== y) {
      if (!issues.coordConflict.includes(id)) issues.coordConflict.push(id);
    }
    if (spec.mode === "raw") {
      if (sample) {
        const sid = keyString(sample.type, sample.values[i]);
        if (sid != null && sid !== "") {
          if (samples.has(sid)) {
            issues.duplicateSample.push(row);
            continue;
          }
          samples.add(sid);
        }
      }
      if (cat) {
        let c = keyString(cat.type, cat.values[i]);
        if (c == null || c === "") {
          issues.missingCategory.push(row);
          c = NA_CATEGORY;
        }
        add(s, c, 1);
      } else s.n += 1;
    } else if (spec.mode === "long") {
      let c = keyString(cat.type, cat.values[i]);
      if (c == null || c === "") {
        issues.missingCategory.push(row);
        c = NA_CATEGORY;
      }
      const k = num(cnt, i);
      if (!Number.isFinite(k) || k < 0) {
        issues.badCount.push(row);
        continue;
      }
      const sig = `${id}\u0000${c}`;
      if (pairSeen.has(sig)) issues.summed.push(row);
      pairSeen.add(sig);
      add(s, c, k);
    } else {
      if (s.rows.length) issues.summed.push(row);
      for (const name of spec.categories ?? []) {
        const col = colOf(table, name);
        const k = num(col, i);
        if (col.values[i] == null) continue;
        if (!Number.isFinite(k) || k < 0) {
          issues.badCount.push(row);
          continue;
        }
        add(s, name, k);
      }
    }
    if (value) {
      const v = num(value, i);
      if (Number.isFinite(v)) s.values.push(v);
    }
    s.rows.push(row);
    used++;
  }
  for (const s of sites) s.value = statOf(s.values, spec.valueStat);
  let categories;
  if (spec.mode === "wide") categories = (spec.categories ?? []).filter((c) => catSeen.has(c));
  else {
    const levels = cat?.levels?.filter((l) => catSeen.has(l)) ?? [];
    const rest = [...catSeen].filter((c) => c !== NA_CATEGORY && !levels.includes(c)).sort(collator.compare);
    categories = [...levels, ...rest, ...(catSeen.has(NA_CATEGORY) && !levels.includes(NA_CATEGORY) ? [NA_CATEGORY] : [])];
  }
  return { sites, categories, issues, nrow: table.nrow, used };
}

// Column guesses by name: site, longitude, latitude, sample and category columns.
export function guessMapColumns(table) {
  const names = table.columns.map((c) => c.name);
  const find = (re) => names.find((n) => re.test(n)) ?? null;
  const numeric = table.columns.filter((c) => c.type === "num").map((c) => c.name);
  const lon = find(/^(lon|long|longitude|lng|x|经度)$/i);
  const lat = find(/^(lat|latitude|y|纬度)$/i);
  const site = find(/site|location|locality|place|pop|地点|采样点/i);
  const sample = find(/sample|^id$|样本/i);
  const count = find(/^(n|count|counts|freq|frequency|number|数量|样本数)$/i);
  const category = names.find((n) => n !== site && n !== sample && n !== lon && n !== lat && n !== count && !numeric.includes(n)) ?? null;
  return { site, lon, lat, sample: sample !== site ? sample : null, category, count, categories: numeric.filter((n) => n !== lon && n !== lat && n !== count) };
}

// Problems with the rows (rows summed into a site on purpose are not counted).
export function issueCount(issues) {
  return Object.entries(issues).reduce((a, [k, x]) => a + (k === "summed" ? 0 : x.length), 0);
}

// ---- Central meridian ----
// The map is centred on `lon0`: longitudes are shifted into [-180, 180) around it, and a ring that crosses the new edge
// of the map is cut there into the pieces on either side (clipping its unwrapped outline against the edge).

export const wrapLon = (lon, lon0 = 0) => {
  const x = (((lon - lon0 + 180) % 360) + 360) % 360 - 180;
  return x === -180 && lon - lon0 > 0 ? 180 : x;
};

function clipX(pts, keep, edge) {
  const out = [];
  const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = pts[i * 2], ay = pts[i * 2 + 1];
    const j = (i + 1) % n;
    const bx = pts[j * 2], by = pts[j * 2 + 1];
    const ina = keep(ax), inb = keep(bx);
    if (ina) out.push(ax, ay);
    if (ina !== inb) out.push(edge, ay + ((by - ay) * (edge - ax)) / (bx - ax));
  }
  return out;
}

export function shiftRing(r, lon0, always = false) {
  if (!lon0 && !always) return [r];
  const u = new Float64Array(r.length);
  let crosses = false;
  for (let i = 0; i < r.length; i += 2) {
    let x = wrapLon(r[i], lon0);
    if (i) {
      const prev = u[i - 2];
      while (x - prev > 180) x -= 360;
      while (x - prev < -180) x += 360;
    }
    u[i] = x;
    u[i + 1] = r[i + 1];
    if (x < -180 || x > 180) crosses = true;
  }
  if (!crosses) return [u];
  const out = [];
  for (const k of [-360, 0, 360]) {
    let p = Array.from(u, (v, i) => (i % 2 ? v : v + k));
    p = clipX(p, (x) => x >= -180, -180);
    if (p.length) p = clipX(p, (x) => x <= 180, 180);
    if (p.length >= 6) out.push(Float64Array.from(p));
  }
  return out;
}

// Centre that keeps the sites together: the middle of the arc they span, opposite to the widest gap between them;
// 0 when that gap already contains the edge of the usual map.
export function autoMeridian(lons) {
  const xs = [...new Set(lons.map((l) => wrapLon(l)))].sort((a, b) => a - b);
  if (xs.length < 2) return 0;
  let gap = -1, at = 0;
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i];
    const b = i + 1 < xs.length ? xs[i + 1] : xs[0] + 360;
    if (b - a > gap) (gap = b - a), (at = i);
  }
  if (at === xs.length - 1) return 0;
  const start = xs[(at + 1) % xs.length];
  const span = 360 - gap;
  return Math.round(wrapLon(start + span / 2) / 5) * 5;
}

// Box of the sites (degrees, around `lon0`) with a margin of 15% of the span and at least 2°; null without sites.
export function sitesBox(sites, lon0 = 0) {
  if (!sites.length) return null;
  const xs = sites.map((s) => wrapLon(s.lon, lon0));
  const ys = sites.map((s) => s.lat);
  const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const mx = Math.max(2, (b[2] - b[0]) * 0.15);
  const my = Math.max(2, (b[3] - b[1]) * 0.15);
  return [Math.max(-180, b[0] - mx), Math.max(-90, b[1] - my), Math.min(180, b[2] + mx), Math.min(90, b[3] + my)];
}

// Graticule step for a span of degrees: about five to eight lines.
export function graticuleStep(span) {
  for (const s of [1, 2, 5, 10, 15, 20, 30]) if (span / s <= 8) return s;
  return 60;
}

export function degreeLabel(v, axis) {
  const a = Math.abs(Math.round(v * 100) / 100);
  if (a === 0) return "0°";
  if (axis === "lat") return `${a}°${v > 0 ? "N" : "S"}`;
  return a === 180 ? "180°" : `${a}°${v > 0 ? "E" : "W"}`;
}

// ---- Symbols ----
// Each glyph keeps its own settings, so switching between points, bubbles and pies restores what was set for each.
// colorBy: "none" (one colour), "category" (pies: the slices; points and bubbles: the site's most frequent category,
//          ties to the earlier category), "value" (the site value on a continuous palette).
// sizeBy:  "none" (`size`), "count" or "value". Points scale the size linearly from `minSize` to `maxSize`; bubbles and
//          pies scale the area in proportion to the number (the largest at `maxSize`, none smaller than `minSize`).
//          Zero, negative and missing numbers draw no symbol and are reported.
// Sizes are ggplot2 point sizes; palettes are TaiJiTree palettes (a name, colours, or colours by category).

export const MAP_GLYPHS = ["point", "bubble", "pie"];
// Point shapes, in the order a categorical shape mapping gives them; each has the area of the circle of the same size.
export const MAP_SHAPES = ["circle", "triangle", "square", "diamond", "triangle_down"];
const SQUARE = Math.sqrt(Math.PI) / 2;
const DIAMOND = Math.sqrt(Math.PI / 2);
const TRIANGLE = Math.sqrt((4 * Math.PI) / Math.sqrt(3)) / Math.sqrt(3);
// Vertices of a shape of radius r around (x, y), y pointing down (screen); null for a circle.
export function shapePoints(shape, x, y, r) {
  if (shape === "square") {
    const s = r * SQUARE;
    return [x - s, y - s, x + s, y - s, x + s, y + s, x - s, y + s];
  }
  if (shape === "diamond") {
    const d = r * DIAMOND;
    return [x, y - d, x + d, y, x, y + d, x - d, y];
  }
  if (shape === "triangle" || shape === "triangle_down") {
    const R = r * TRIANGLE;
    const k = shape === "triangle" ? 1 : -1;
    return [-90, 30, 150].flatMap((deg) => [x + R * Math.cos((deg * Math.PI) / 180), y + k * R * Math.sin((deg * Math.PI) / 180)]);
  }
  return null;
}
export const COLOR_BY = { point: ["none", "category", "value"], bubble: ["none", "category", "value"], pie: ["category"] };
export const SIZE_BY = { point: ["none", "count", "value"], bubble: ["count", "value"], pie: ["none", "count", "value"] };
const SYMBOL_COMMON = { color: "#1f77b4", palette: null, valuePalette: null, naColor: "#7F7F7F", share: null, alpha: 0.85, border: "#333333", linewidth: 0.2, shape: "circle", shapeBy: "none" };
export const SYMBOL_DEFAULTS = {
  point: { ...SYMBOL_COMMON, colorBy: "none", sizeBy: "none", size: 3, minSize: 1, maxSize: 6 },
  bubble: { ...SYMBOL_COMMON, colorBy: "none", sizeBy: "count", size: 3, minSize: 0, maxSize: 10 },
  pie: { ...SYMBOL_COMMON, colorBy: "category", sizeBy: "count", size: 4, minSize: 0, maxSize: 10 },
};
const LIMITS = { alpha: [0, 1], size: [0.1, 50], minSize: [0, 80], maxSize: [0.1, 80], linewidth: [0, 5] };

const isHex = (c) => typeof c === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c);
const isPalette = (p) => p == null || typeof p === "string" || (Array.isArray(p) && p.every(isHex)) || (typeof p === "object" && Object.values(p).every(isHex));

export function normalizeSymbol(glyph, sym = {}) {
  const d = SYMBOL_DEFAULTS[glyph];
  const out = { ...d };
  for (const k of ["color", "naColor", "border"]) if (isHex(sym[k])) out[k] = sym[k];
  for (const k of ["palette", "valuePalette"]) if (sym[k] !== undefined && isPalette(sym[k])) out[k] = sym[k] ?? null;
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) if (Number.isFinite(Number(sym[k])) && sym[k] !== null && sym[k] !== "") out[k] = Math.min(hi, Math.max(lo, Number(sym[k])));
  if (COLOR_BY[glyph].includes(sym.colorBy)) out.colorBy = sym.colorBy;
  if (SIZE_BY[glyph].includes(sym.sizeBy)) out.sizeBy = sym.sizeBy;
  // Shapes are for points; bubbles and pies are circles.
  if (glyph === "point" && MAP_SHAPES.includes(sym.shape)) out.shape = sym.shape;
  if (glyph === "point" && sym.shapeBy === "category") out.shapeBy = "category";
  if (out.minSize > out.maxSize) out.minSize = out.maxSize;
  out.share = sym.share && typeof sym.share.panel === "string" && typeof sym.share.target === "string" ? { panel: sym.share.panel, target: sym.share.target } : null;
  return out;
}

// Symbol settings of every glyph; a style written before glyphs kept their own settings gives its values to all.
export function normalizeSymbols(style = {}) {
  const flat = {};
  if (!style.symbols) {
    for (const k of ["color", "alpha", "size", "maxSize", "border", "linewidth", "palette"]) if (style[k] !== undefined) flat[k] = style[k];
  }
  const out = {};
  for (const g of MAP_GLYPHS) {
    const legacy = { ...flat };
    if (!style.symbols && style.sizeBy) legacy.sizeBy = g === "bubble" && style.sizeBy === "none" ? "count" : g === "point" ? "none" : style.sizeBy;
    out[g] = normalizeSymbol(g, { ...legacy, ...(style.symbols?.[g] ?? {}) });
  }
  return out;
}

// Colours of the categories (NA takes the missing-value colour); a level palette fixes colours by category value.
export function categoryColors(categories, palette, naColor = "#7F7F7F") {
  const real = categories.filter((c) => c !== NA_CATEGORY);
  const cols = discreteColors(palette, real.length, real);
  const out = new Map(real.map((c, i) => [c, hexOf(cols[i])]));
  if (categories.includes(NA_CATEGORY)) out.set(NA_CATEGORY, naColor);
  return out;
}


export function dominantCategory(site, categories) {
  let best = null;
  let k = 0;
  for (const c of categories) {
    const v = site.counts.get(c) ?? 0;
    if (v > k) (best = c), (k = v);
  }
  return best;
}

const finiteRange = (values) => {
  const f = values.filter(Number.isFinite);
  return f.length ? [Math.min(...f), Math.max(...f)] : [NaN, NaN];
};

// Fill of each site (pies: the slices [category, count, colour] in category order) and the colour legend.
export function symbolFills(sites, sym, glyph, categories, { title = null } = {}) {
  const colorBy = glyph === "pie" ? "category" : sym.colorBy;
  if (colorBy === "category") {
    const cols = categoryColors(categories, sym.palette, sym.naColor);
    const fills = sites.map((s) => {
      if (glyph === "pie") return { slices: categories.filter((c) => (s.counts.get(c) ?? 0) > 0).map((c) => [c, s.counts.get(c), cols.get(c)]) };
      const c = dominantCategory(s, categories);
      return { color: c == null ? sym.naColor : cols.get(c) };
    });
    const shown = categories.filter((c) => sites.some((s) => (s.counts.get(c) ?? 0) > 0));
    return { fills, legend: shown.length ? { field: "color", title, kind: "discrete", items: shown.map((c) => ({ label: c, color: cols.get(c) })) } : null };
  }
  if (colorBy === "value") {
    const [lo, hi] = finiteRange(sites.map((s) => s.value));
    const ramp = rampColors(paletteColors(sym.valuePalette, DEFAULT_CONTINUOUS), 256);
    const at = (v) => (Number.isFinite(v) ? hexOf(rampAt(ramp, hi > lo ? (v - lo) / (hi - lo) : 0.5)) : sym.naColor);
    return { fills: sites.map((s) => ({ color: at(s.value) })), legend: Number.isFinite(lo) ? { field: "color", title, kind: "continuous", lo, hi, ramp: rampColors(paletteColors(sym.valuePalette, DEFAULT_CONTINUOUS), 64) } : null };
  }
  return { fills: sites.map(() => ({ color: sym.color })), legend: null };
}

// Rounds to one significant digit (size legend breaks), as signif(x, 1) in R.
const signif1 = (x) => Number(x.toPrecision(1));

// Point size of each site (0: not drawn), the sites left out and the size legend (breaks as point sizes).
export function symbolSizes(sites, sym, glyph, { title = null } = {}) {
  const skipped = { zero: [], negative: [], missing: [] };
  if (sym.sizeBy === "none") return { sizes: sites.map(() => sym.size), skipped, legend: null };
  const vals = sites.map((s) => (sym.sizeBy === "count" ? s.n : s.value));
  sites.forEach((s, i) => {
    const v = vals[i];
    if (!Number.isFinite(v)) skipped.missing.push(s.id);
    else if (glyph !== "point" && v === 0) skipped.zero.push(s.id);
    else if (glyph !== "point" && v < 0) skipped.negative.push(s.id);
  });
  if (glyph === "point") {
    const [lo, hi] = finiteRange(vals);
    const at = (v) => sym.minSize + (sym.maxSize - sym.minSize) * (hi > lo ? (v - lo) / (hi - lo) : 0.5);
    const breaks = Number.isFinite(lo) ? [...new Set(hi > lo ? [lo, (lo + hi) / 2, hi] : [lo])] : [];
    return { sizes: vals.map((v) => (Number.isFinite(v) ? at(v) : 0)), skipped, legend: breaks.length ? { field: "size", title, kind: "size", breaks: breaks.map((v) => ({ value: v, size: at(v) })) } : null };
  }
  const max = Math.max(0, ...vals.filter(Number.isFinite));
  const at = (v) => Math.max(sym.minSize, sym.maxSize * Math.sqrt(v / max));
  const sizes = vals.map((v) => (Number.isFinite(v) && v > 0 && max > 0 ? at(v) : 0));
  // Breaks near a quarter and a half of the largest number (whole numbers for counts) and the largest.
  const nice = (x) => (sym.sizeBy === "count" ? Math.max(1, Math.round(x)) : signif1(x));
  const breaks = max > 0 ? [...new Set([nice(max / 4), nice(max / 2), max])].filter((v) => v > 0 && v <= max).sort((a, b) => a - b) : [];
  return { sizes, skipped, legend: breaks.length ? { field: "size", title, kind: "size", breaks: breaks.map((v) => ({ value: v, size: at(v) })) } : null };
}

// Shape of each site (points: fixed, or the shape of the site's most frequent category) and the shape legend.
export function symbolShapes(sites, sym, glyph, categories, { title = null } = {}) {
  if (glyph !== "point" || sym.shapeBy !== "category") return { shapes: sites.map(() => (glyph === "point" ? sym.shape : "circle")), legend: null };
  const real = categories.filter((c) => c !== NA_CATEGORY);
  const of = new Map(real.map((c, i) => [c, MAP_SHAPES[i % MAP_SHAPES.length]]));
  const shapes = sites.map((s) => of.get(dominantCategory(s, real)) ?? "circle");
  const shown = real.filter((c) => sites.some((s) => dominantCategory(s, real) === c));
  return { shapes, legend: shown.length ? { field: "shape", title, kind: "discrete", items: shown.map((c) => ({ label: c, shape: of.get(c) })) } : null };
}

// ---- Layers ----
// A map panel draws any number of layers over its base map, each with its own dataset and columns (`source`), glyph
// (`type`), symbol settings and legend titles; the first layer of the list is drawn on top. Layer ids are stable.
export const LAYER_LEGENDS = ["color", "size", "shape"];

// ---- Geographic layers ----
// Imported vector (shapefile) and raster (GeoTIFF) data are layers of their own: the layer keeps its style and a
// reference `geo.source` to a data source of the figure (geosource.js); the data itself is never part of the layer.
export const GEO_TYPES = ["vector", "raster"];
export const VECTOR_COLOR_BY = ["none", "category", "value"];
export const RASTER_MODES = ["auto", "rgb", "continuous", "categorical"];
export const RASTER_RESAMPLE = ["auto", "nearest", "bilinear"];
export const VECTOR_STYLE = { color: "#DCE8F2", alpha: 1, border: "#8795a3", linewidth: 0.2, shape: "circle", size: 2, colorBy: "none", field: null, palette: null, valuePalette: null, naColor: "#7F7F7F" };
export const RASTER_STYLE = { mode: "auto", bands: null, range: null, palette: null, valuePalette: null, alpha: 1, resample: "auto", nodata: null };

function normalizeGeoLayer(l, fallbackId) {
  const type = l.type;
  const legend = l.legend ?? {};
  const s = l.style ?? {};
  const num = (v, lo, hi, d) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
  let style;
  if (type === "vector") {
    style = { ...VECTOR_STYLE };
    for (const k of ["color", "border", "naColor"]) if (isHex(s[k])) style[k] = s[k];
    style.alpha = num(s.alpha, 0, 1, style.alpha);
    style.linewidth = num(s.linewidth, 0, 5, style.linewidth);
    style.size = num(s.size, 0.1, 50, style.size);
    if (MAP_SHAPES.includes(s.shape)) style.shape = s.shape;
    if (VECTOR_COLOR_BY.includes(s.colorBy)) style.colorBy = s.colorBy;
    style.field = typeof s.field === "string" && s.field ? s.field : null;
    for (const k of ["palette", "valuePalette"]) if (s[k] !== undefined && isPalette(s[k])) style[k] = s[k] ?? null;
    if (style.colorBy !== "none" && !style.field) style.colorBy = "none";
  } else {
    style = { ...RASTER_STYLE };
    if (RASTER_MODES.includes(s.mode)) style.mode = s.mode;
    if (Array.isArray(s.bands) && [1, 3].includes(s.bands.length) && s.bands.every((b) => Number.isInteger(b) && b >= 1)) style.bands = [...s.bands];
    if (Array.isArray(s.range) && s.range.length === 2 && s.range.every(Number.isFinite) && s.range[0] < s.range[1]) style.range = [...s.range];
    for (const k of ["palette", "valuePalette"]) if (s[k] !== undefined && isPalette(s[k])) style[k] = s[k] ?? null;
    style.alpha = num(s.alpha, 0, 1, style.alpha);
    if (RASTER_RESAMPLE.includes(s.resample)) style.resample = s.resample;
    style.nodata = s.nodata !== null && s.nodata !== "" && Number.isFinite(Number(s.nodata)) ? Number(s.nodata) : null;
  }
  return {
    id: typeof l.id === "string" && l.id ? l.id : fallbackId,
    type,
    name: typeof l.name === "string" && l.name.trim() ? l.name.trim() : null,
    visible: l.visible !== false,
    geo: { source: typeof l.geo?.source === "string" && l.geo.source ? l.geo.source : null },
    style,
    legend: {
      hidden: (legend.hidden ?? []).filter((f) => LAYER_LEGENDS.includes(f)),
      shown: (legend.shown ?? []).filter((f) => LAYER_LEGENDS.includes(f)),
      titles: Object.fromEntries(Object.entries(legend.titles ?? {}).filter(([k, v]) => LAYER_LEGENDS.includes(k) && typeof v === "string")),
    },
  };
}

export function normalizeMapLayer(l = {}, fallbackId = "layer1") {
  if (GEO_TYPES.includes(l.type)) return normalizeGeoLayer(l, fallbackId);
  const type = MAP_GLYPHS.includes(l.type) ? l.type : "point";
  const legend = l.legend ?? {};
  return {
    id: typeof l.id === "string" && l.id ? l.id : fallbackId,
    type,
    name: typeof l.name === "string" && l.name.trim() ? l.name.trim() : null,
    visible: l.visible !== false,
    source: l.source?.dataset != null && l.source.spec && MAP_MODES.includes(l.source.spec.mode) ? { dataset: l.source.dataset, spec: { valueStat: "mean", ...l.source.spec, ...(VALUE_STATS.includes(l.source.spec.valueStat) ? {} : { valueStat: "mean" }) } } : null,
    symbol: normalizeSymbol(type, l.symbol ?? {}),
    legend: {
      hidden: (legend.hidden ?? []).filter((f) => LAYER_LEGENDS.includes(f)),
      shown: (legend.shown ?? []).filter((f) => LAYER_LEGENDS.includes(f)),
      titles: Object.fromEntries(Object.entries(legend.titles ?? {}).filter(([k, v]) => LAYER_LEGENDS.includes(k) && typeof v === "string")),
    },
  };
}

// A map panel saved before it had layers (one glyph with its own source and the legend titles of the panel) becomes
// one layer of that glyph with the same settings.
export function migrateMapState(st = {}) {
  if (Array.isArray(st.layers)) return st;
  const style = st.style ?? {};
  const glyph = MAP_GLYPHS.includes(style.glyph) ? style.glyph : "point";
  const symbols = normalizeSymbols(style);
  const { hidden = [], titles = {}, ...legend } = st.legend ?? {};
  const layers = st.source?.dataset != null ? [{ id: "layer1", type: glyph, visible: true, source: st.source, symbol: symbols[glyph], legend: { hidden, titles } }] : [];
  const panelStyle = Object.fromEntries(["land", "landBorder", "ocean", "graticule", "graticuleLabels"].filter((k) => style[k] !== undefined).map((k) => [k, style[k]]));
  const { source: _, ...rest } = st;
  return { ...rest, style: panelStyle, legend, layers, activeLayer: layers[0]?.id ?? null };
}
