import { scaleKey, mapColumn, dominantColors, scopeStats, mergeStats, legendOf, columnKind, gradientOf } from "./colormap.js";
import { LAYER_TYPES, layerById } from "./layers.js";
import { textTargets } from "./texts.js";
import { rangeTargets } from "./ranges.js";

// Columns of field references { data, field }: through the App's tables; a plain state object has only the tree's own data.
const metaOf = (app, data) => (app.metaOf ? app.metaOf(data) : data == null ? app.meta : null);
const columnOf = (app, ref) => (ref?.field != null ? (metaOf(app, ref.data)?.columns.get(ref.field) ?? null) : null);

// Mapping targets: the branch ("branch") and each mappable layer (layer id), in layer order. The order matches the R code: consecutive identical mappings share one colour scale
// (the reuse rule of add_mapped_color_scale); hidden layers produce no code and take no part in legends and scales.
export function mapTargets(app) {
  return ["branch", ...app.layers.filter((l) => LAYER_TYPES[l.type].mapped).map((l) => l.id)];
}

export function specOf(app, key) {
  return key === "branch" ? app.branchSpec : layerById(app.layers, key)?.params.colorBy;
}

function scopeOf(tree, app, key) {
  if (key === "branch") return [[0, tree.N]];
  const layer = layerById(app.layers, key);
  const scope = LAYER_TYPES[layer.type].scope;
  if (scope === "ranges") return rangeTargets(tree, app.lay, app.meta, layer.params).nodes.map((u) => [u, u + 1]);
  if (scope === "targets") return Array.from(textTargets(tree, app.lay, layer.params.source === "annotation" ? app.meta : metaOf(app, layer.params.data), layer.params).nodes, (u) => [u, u + 1]);
  if (scope === "all") return [[0, tree.N]];
  if (scope === "root") return [[tree.root, tree.root + 1]];
  return scope === "nodes" ? [[tree.n, tree.N]] : [[0, tree.n]];
}

const sameSpec = (a, b, continuous) => scaleKey(a, continuous) === scaleKey(b, continuous);

// Branch gradient along the branch: numeric field and continuous not set to FALSE (R default TRUE).
export function branchGradient(app) {
  const spec = app.branchSpec;
  return !!spec && spec.continuous !== false && columnOf(app, spec)?.kind === "num";
}

// The dominant colour of internal branches applies to categorical fields only.
export const dominantApplies = (spec, col) => !!spec?.dominant && col?.kind !== "num";

// `withColors`: true, false, or a set of target keys (only their scales get colours; legends are always computed).
export function computeMappings(app, withColors = true, withGradient = true) {
  const out = { colors: {}, legends: [], gradient: null };
  if (!app.tree) return out;
  const live = mapTargets(app)
    .map((key) => ({ key, spec: specOf(app, key) }))
    .filter((t) => t.spec && columnOf(app, t.spec) && (t.key === "branch" || (layerById(app.layers, t.key).visible && !layerById(app.layers, t.key).params.inherit)));
  // An outer point layer with a mapped colour starts its own colour scale in R, so the layers on either side of it
  // never share one.
  const breaks = new Set();
  let seen = 0;
  for (const l of app.layers) {
    if (live.some((t) => t.key === l.id)) seen++;
    else if (l.type === "extra_point" && l.visible && l.params.colorField) breaks.add(seen);
  }
  const groups = [];
  const first = live[0]?.key === "branch" ? 1 : 0;
  live.forEach((t, i) => {
    const last = groups.at(-1);
    if (last && sameSpec(last.spec, t.spec, columnOf(app, t.spec).kind === "num") && !breaks.has(i - first)) last.keys.push(t.key);
    else groups.push({ spec: t.spec, keys: [t.key] });
  });
  // The tips under collapsed clades that inherit their fill are drawn on the wedge, so the branch colour scale includes them.
  const wedgeTips = app.scaleHidden?.() ?? app.lay?.hidden;
  for (const g of groups) {
    const col = columnOf(app, g.spec);
    const hidden = g.keys.includes("branch") ? wedgeTips : app.lay?.hidden;
    const stats = mergeStats(col, g.keys.map((k) => scopeStats(col, scopeOf(app.tree, app, k), hidden)));
    const colored = withColors === true || (withColors instanceof Set && g.keys.some((k) => withColors.has(k)));
    if (colored) {
      const rgba = mapColumn(col, g.spec, stats, app.tree.N);
      for (const k of g.keys) out.colors[k] = rgba;
      if (g.keys.includes("branch") && dominantApplies(g.spec, col)) out.colors.branch = dominantColors(col, g.spec, stats, app.tree, rgba);
    }
    // Without colours (R's own colours kept, app.remap(false)) the branch still takes its gradient; a recolouring of
    // other targets leaves it alone.
    if (withGradient && (colored || withColors === false) && g.keys.includes("branch") && branchGradient(app)) out.gradient = gradientOf(col, g.spec, stats, app.tree);
    out.legends.push({ ...legendOf(col, g.spec, stats), keys: g.keys });
    const lg = out.legends.at(-1);
    lg.defaultTitle = lg.title;
    lg.title = app.legend?.titles?.[lg.field] ?? lg.title;
  }
  return out;
}

// Kind of the column a field reference { data, field } points at (null when it is missing).
export function fieldKind(app, ref) {
  const col = columnOf(app, ref);
  return col ? columnKind(col) : null;
}

// Scale signature: colours need recomputing only when the range or level set changes (e.g. collapsing or expanding changes the visible nodes).
export function mappingSignature(legends) {
  return JSON.stringify(legends.map((l) => [l.title, l.kind, l.lo, l.hi, l.items?.map((i) => i.label), l.keys]));
}
