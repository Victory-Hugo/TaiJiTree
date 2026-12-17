import { hexRgb } from "./theme.js";

// Local styles that sit over the colour mapping and leave it (and its legend) untouched: the branch colours of clades
// (adjust_clade_color()) and the colours of single tip labels or the tips of a clade (adjust_tip_label_color()).
// Both are lists of rules in the order they were made; the layouts and geometry never depend on them.

const upper = (hex) => String(hex).toUpperCase();
const rgb = (hex) => [...hexRgb(hex), hex.length === 9 ? parseInt(hex.slice(7, 9), 16) : 255];
const css = (hex) => {
  const [r, g, b, a] = rgb(hex);
  return `rgba(${r},${g},${b},${a / 255})`;
};

// A clade's rule is replaced, not stacked. A rule on a tip colours the branch of that tip only.
export function withCladeColor(rules, node, color) {
  const rest = rules.filter((r) => r.node !== node);
  return color ? [...rest, { node, color: upper(color) }] : rest;
}

// Branch colours of many tips at once: `nodes[i]` gets `hex[i]`, replacing the rules of those tips.
export function withTipBranchColors(rules, nodes, hex) {
  const set = new Set(nodes);
  const out = rules.filter((r) => !set.has(r.node));
  for (let i = 0; i < nodes.length; i++) out.push({ node: nodes[i], color: upper(hex[i]) });
  return out;
}

// Clades from the largest to the smallest, so that an inner clade is painted over the clade around it.
export function cladeOrder(tree, rules) {
  return rules.slice().sort((a, b) => tree.tipCount[b.node] - tree.tipCount[a.node] || a.node - b.node);
}

// The branch colours of the tree with the clade colours painted over `base` ({ static } | { rgba, gradient } | null):
// the incoming branch of each clade root, every branch below it and the connecting lines of its internal nodes. Nodes
// of a painted clade are drawn flat, without the gradient along the branch.
export function paintClades(app, base) {
  const rules = app.cladeColors;
  if (!rules?.length || !app.tree) return base ?? null;
  const { tree } = app;
  const { n, N, tipLo, tipCount, intEnd } = tree;
  const rgba = new Uint8Array(N * 4);
  if (base?.rgba) rgba.set(base.rgba);
  else {
    const fixed = base?.static ?? rgb(app.theme.fgcolor);
    for (let v = 0; v < N; v++) rgba.set(fixed, v * 4);
  }
  const gradient = base?.gradient ? { ...base.gradient, values: Float32Array.from(base.gradient.values) } : null;
  const paint = (from, to, c) => {
    for (let v = from; v < to; v++) {
      rgba.set(c, v * 4);
      if (gradient) gradient.values[v * 2] = -2;
    }
  };
  for (const { node, color } of cladeOrder(tree, rules)) {
    const c = rgb(color);
    paint(node, intEnd[node], c);
    paint(tipLo[node], tipLo[node] + tipCount[node], c);
  }
  return { rgba, gradient };
}

// Rules for tip label colours: { node, color } colours all tips of a clade, { labels, color } the named tips; a null
// colour clears them again. Later rules replace earlier ones.
export function tipColorMap(tree, rules) {
  const out = new Array(tree.n).fill(null);
  if (!rules?.length) return out;
  let byLabel = null;
  for (const r of rules) {
    const color = r.color ? upper(r.color) : null;
    if (r.node != null) {
      const lo = r.node < tree.n ? r.node : tree.tipLo[r.node];
      const count = r.node < tree.n ? 1 : tree.tipCount[r.node];
      for (let t = lo; t < lo + count; t++) out[t] = color;
    } else {
      if (!byLabel) {
        byLabel = new Map();
        for (let t = 0; t < tree.n; t++) {
          const l = tree.labelText.slice(tree.labelOff[t], tree.labelOff[t + 1]);
          if (!byLabel.has(l)) byLabel.set(l, []);
          byLabel.get(l).push(t);
        }
      }
      for (const l of r.labels) for (const t of byLabel.get(l) ?? []) out[t] = color;
    }
  }
  return out;
}

// CSS colours of the tips that have a local colour (null for the others); null when there are no rules. Cached until the
// rules or the tree change.
export function tipLocalColors(app) {
  const rules = app.tipColors;
  if (!rules?.length || !app.tree) return null;
  const cache = app.tipColorCache;
  if (cache && cache.rules === rules && cache.tree === app.tree) return cache.colors;
  const colors = tipColorMap(app.tree, rules).map((c) => (c ? css(c) : null));
  app.tipColorCache = { rules, tree: app.tree, colors };
  return colors;
}

// A rule for `target` ({ node } or { labels }) with `color` (null clears), put after the others. Earlier rules for the
// same node, or for the same labels, are dropped; a clearing rule that no earlier rule colours is not kept.
export function withTipColor(tree, rules, target, color) {
  let rest;
  if (target.node != null) rest = rules.filter((r) => r.node !== target.node);
  else {
    const gone = new Set(target.labels);
    rest = rules.map((r) => (r.labels ? { ...r, labels: r.labels.filter((l) => !gone.has(l)) } : r)).filter((r) => r.node != null || r.labels.length);
  }
  const rule = target.node != null ? { node: target.node, color: color ? upper(color) : null } : { labels: [...target.labels], color: color ? upper(color) : null };
  const next = [...rest, rule];
  if (color) return next;
  const before = tipColorMap(tree, rest);
  const lo = target.node != null ? (target.node < tree.n ? target.node : tree.tipLo[target.node]) : -1;
  const count = target.node != null ? (target.node < tree.n ? 1 : tree.tipCount[target.node]) : 0;
  const colored = target.node != null ? before.slice(lo, lo + count).some(Boolean) : tipColorMap(tree, [{ labels: target.labels, color: "#000000" }]).some((c, t) => c && before[t]);
  return colored ? next : rest;
}

// Rules written for the tips of the new tree: node references follow `to(old)` (-1 drops the rule), labels stay.
export function mapTipRules(rules, to) {
  const out = [];
  for (const r of rules) {
    if (r.node == null) out.push(r);
    else {
      const v = to(r.node);
      if (v >= 0) out.push({ ...r, node: v });
    }
  }
  return out;
}

export function mapCladeRules(rules, to) {
  const out = [];
  for (const r of rules) {
    const v = to(r.node);
    if (v >= 0) out.push({ ...r, node: v });
  }
  return out;
}
