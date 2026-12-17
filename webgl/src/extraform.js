// UI intent is saved with layer parameters; renderers and the R API consume the mapped fields.
export const EXTRA_GROUPS = ["data", "mapping", "style", "scale", "track", "advanced"];
export function extraFormat(type, p) {
  return p.guiFormat ?? (p.variable ? "long" : p.columns?.length || type === "extra_heatmap" ? "wide" : "value");
}
export function formatPatch(type, p, mode, cols) {
  const names = new Set(cols.map(c => c.name));
  const numeric = cols.filter(c => c.kind === "num" && c.name !== p.dataBy);
  const valid = (name) => names.has(name) ? name : null;
  const value = valid(p.value ?? p.guiLongValue);
  const saved = { guiWideColumns: extraFormat(type, p) === "wide" ? [...(p.columns ?? [])] : p.guiWideColumns ?? [], guiLongVariable: p.variable ?? p.guiLongVariable ?? null, guiLongValue: p.value ?? p.guiLongValue ?? null };
  if (mode === "wide") return { ...saved, guiFormat: mode, columns: saved.guiWideColumns.filter(n => names.has(n)), variable: null, value: null };
  if (mode === "value") return { ...saved, guiFormat: mode, columns: [], variable: null, value };
  // Never infer an identifier or an arbitrary first column as the measurement.
  const candidates = cols.filter(c => c.kind !== "num" && c.name !== p.dataBy);
  return { ...saved, guiFormat: mode, columns: [], variable: valid(p.variable ?? p.guiLongVariable) ?? (candidates.length === 1 ? candidates[0].name : null),
    value: value && (type !== "extra_heatmap" || numeric.some(c => c.name === value)) ? value : numeric.length === 1 ? numeric[0].name : null };
}
export function sourcePatch(type, p, cols) {
  const names = new Set(cols.map(c => c.name));
  const nums = new Set(cols.filter(c => c.kind === "num").map(c => c.name));
  const patch = {};
  for (const key of ["value", "variable", "group", "colorField", "fillField", "sizeField"]) {
    const allowed = key === "sizeField" || (key === "value" && type !== "extra_tile") ? nums : names;
    if (p[key] != null && !allowed.has(p[key])) patch[key] = null;
  }
  if (p.columns) patch.columns = p.columns.filter(n => names.has(n));
  if (p.stats) patch.stats = Object.fromEntries(Object.entries(p.stats).map(([k, n]) => [k, (k === "outliers" ? names : nums).has(n) ? n : null]));
  if (p.colorField && p.colorField === p.fillField && patch.fillField === null) patch.colorField = null;
  return patch;
}
// Node pies share the data, mapping, style and advanced groups; their size and angle replace the outer-track groups.
export const PIE_GROUPS = ["data", "mapping", "style", "size", "advanced"];
export function pieFieldGroup(f) {
  if (["pie-status", "pie-data"].includes(f.kind)) return "data";
  if (["pie-format", "extra-cols", "extra-col"].includes(f.kind)) return "mapping";
  if (f.kind === "extra-size" || ["sizeUnit", "sizeRange", "startAngle"].includes(f.prop)) return "size";
  return "style";
}
export function fieldGroup(f) {
  if (["extra-data", "extra-status"].includes(f.kind)) return "data";
  if (["track", "width", "gap"].includes(f.prop)) return "track";
  if (["limits", "axis", "grid"].includes(f.prop)) return "scale";
  if (["extra-format", "extra-cols", "extra-col", "box-mode", "box-stats", "extra-color", "extra-size"].includes(f.kind)) return "mapping";
  if (["naAction", "closed", "coef", "trim", "bw", "adjust", "points"].includes(f.prop)) return "advanced";
  return "style";
}

export function trackConflict(layers, targetId = null) {
  const valueTypes = new Set(['extra_absolute_bar', 'extra_relative_bar', 'extra_point', 'extra_line', 'extra_boxplot', 'extra_violin', 'extra_ridge']);
  const tracks = new Map();
  let max = 0;
  for (const l of layers) {
    if (!l.visible || !l.type.startsWith('extra_')) continue;
    const p = l.params, track = p.track ?? max + 1;
    max = Math.max(max, track);
    const peers = tracks.get(track) ?? [];
    for (const other of peers) {
      if (targetId != null && l.id !== targetId && other.id !== targetId) continue;
      const q = other.params;
      if (!valueTypes.has(l.type) || !valueTypes.has(other.type)) return {code:'trackShare', track};
      if (p.width != null && q.width != null && p.width !== q.width) return {code:'trackWidth', track};
      if (p.gap != null && q.gap != null && p.gap !== q.gap) return {code:'trackGap', track};
      if (p.limits && q.limits && (p.limits[0] !== q.limits[0] || p.limits[1] !== q.limits[1])) return {code:'trackLimits', track};
    }
    tracks.set(track, [...peers, l]);
  }
  return null;
}
