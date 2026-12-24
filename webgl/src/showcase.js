import { parseNewick, labelOf, idOf } from "./model.js";
import { tableFromText } from "./meta.js";
import { defaultLayers } from "./layers.js";

export const SHOWCASE_TIPS = 500;
const LINEAGES = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta"];
const HOSTS = ["human", "bird", "pig", "bat", "cattle"];
const REGIONS = ["Asia", "Europe", "Africa", "Americas"];
const COMPONENTS = ["core", "accessory", "mobile", "unique"];

function stream(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Yule-type tree built backwards: random pairs join with waiting times growing towards the root, so clade sizes and depths vary.
function randomTreeNewick(n, rnd) {
  let pool = Array.from({ length: n }, (_, i) => ({ s: `t${i + 1}`, h: 0 }));
  let t = 0;
  while (pool.length > 1) {
    const k = pool.length;
    t += -Math.log(1 - rnd()) / k;
    const i = Math.floor(rnd() * k);
    const a = pool[i];
    pool[i] = pool[k - 1];
    pool.pop();
    const j = Math.floor(rnd() * pool.length);
    const b = pool[j];
    pool[j] = { s: `(${a.s}:${(t - a.h).toFixed(5)},${b.s}:${(t - b.h).toFixed(5)})`, h: t };
  }
  return `${pool[0].s};`;
}

// Splits the tree into disjoint clades (largest first, both children at least MIN_CLADE tips); each clade is one lineage, so lineages are monophyletic and never nested.
const MIN_CLADE = 10;
function assignLineages(tree, size, order, lineage) {
  const kids = (v) => {
    const out = [];
    for (let c = tree.firstChild[v]; c >= 0; c = tree.nextSibling[c]) out.push(c);
    return out;
  };
  let clades = [tree.root];
  while (clades.length < LINEAGES.length) {
    let best = -1;
    for (let i = 0; i < clades.length; i++) {
      const ks = kids(clades[i]);
      if (ks.length > 1 && ks.every((c) => size[c] >= MIN_CLADE) && (best < 0 || size[clades[i]] > size[clades[best]])) best = i;
    }
    if (best < 0) break;
    clades.splice(best, 1, ...kids(clades[best]));
  }
  const rank = new Map(clades.map((c) => [c, 0]));
  let k = 0;
  for (const v of order) if (rank.has(v)) rank.set(v, k++);
  for (const v of order) {
    if (rank.has(v)) lineage[v] = rank.get(v);
    else if (tree.parent[v] >= 0) lineage[v] = lineage[tree.parent[v]];
  }
}

const gauss = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const csv = (head, rows) => `${head.join(",")}\n${rows.map((r) => r.join(",")).join("\n")}\n`;

// Random but reproducible data on the tree: lineage / host / region follow the clades, continuous traits drift along
// the branches (so neighbouring tips look alike), and every outer layer has a table of its own.
export function showcaseData(nTips = SHOWCASE_TIPS, seed = 2025) {
  const rnd = stream(seed);
  const newick = randomTreeNewick(nTips, rnd);
  const tree = parseNewick(newick);
  const order = [];
  const stack = [tree.root];
  while (stack.length) {
    const p = stack.pop();
    order.push(p);
    for (let c = tree.firstChild[p]; c >= 0; c = tree.nextSibling[c]) stack.push(c);
  }
  const size = new Int32Array(tree.N);
  for (let i = order.length - 1; i >= 0; i--) {
    const v = order[i];
    if (v < tree.n) size[v] = 1;
    if (tree.parent[v] >= 0) size[tree.parent[v]] += size[v];
  }
  const traitCount = 6;
  const trait = Array.from({ length: traitCount }, () => new Float64Array(tree.N));
  const lineage = new Int8Array(tree.N).fill(-1);
  const host = new Array(tree.N);
  const region = new Array(tree.N);
  const depth = new Float64Array(tree.N);
  host[tree.root] = 0;
  assignLineages(tree, size, order, lineage);
  region[tree.root] = 0;
  for (const p of order) {
    for (let c = tree.firstChild[p]; c >= 0; c = tree.nextSibling[c]) {
      depth[c] = depth[p] + 1;
      host[c] = rnd() < 0.07 ? Math.floor(rnd() * HOSTS.length) : host[p];
      region[c] = rnd() < 0.09 ? Math.floor(rnd() * REGIONS.length) : region[p];
      for (let k = 0; k < traitCount; k++) trait[k][c] = trait[k][p] + gauss(rnd) * (0.35 + 0.1 * k) * (size[c] > 3 ? 1 : 0.5);
    }
  }
  const norm = trait.map((x) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let v = 0; v < tree.N; v++) {
      lo = Math.min(lo, x[v]);
      hi = Math.max(hi, x[v]);
    }
    return (v) => (x[v] - lo) / (hi - lo || 1);
  });
  const lineageName = (v) => (lineage[v] < 0 ? "" : LINEAGES[lineage[v]]);
  const maxDepth = Math.max(...depth);
  const nodeClass = (v) => (depth[v] < maxDepth * 0.3 ? "basal" : depth[v] < maxDepth * 0.65 ? "intermediate" : "recent");
  const tips = [];
  for (let v = 0; v < tree.n; v++) tips.push(v);

  const tipHead = ["node", "lineage", "host", "region", "node_class", "support", "growth", "salinity", "oxygen", "temperature"];
  const tipRows = [];
  for (let v = 0; v < tree.N; v++) {
    const isTip = v < tree.n;
    tipRows.push([
      idOf(tree, v), lineageName(v), HOSTS[host[v]], REGIONS[region[v]], nodeClass(v), isTip ? "" : Math.round(55 + rnd() * 45),
      ...[0, 1, 2, 3].map((k) => (isTip ? (norm[k](v) * 100 + gauss(rnd) * 4).toFixed(2) : "")),
    ]);
  }
  const composition = csv(["sample_id", "component", "count"], tips.flatMap((v) => COMPONENTS.map((c, k) => [
    labelOf(tree, v), c, Math.max(1, Math.round((12 + norm[k + 1](v) * 38) * [1.4, 1, 0.6, 0.35][k] * (0.8 + rnd() * 0.4))),
  ])));
  const assay = csv(["sample_id", "host", "measure"], tips.flatMap((v) => {
    const mean = 14 + norm[1](v) * 26;
    return Array.from({ length: 8 }, () => [labelOf(tree, v), HOSTS[host[v]], (mean + gauss(rnd) * (1.5 + 3 * norm[2](v)) + (rnd() < 0.05 ? 9 : 0)).toFixed(2)]);
  }));
  const expression = csv(["sample_id", "lineage", "expression"], tips.flatMap((v) => {
    const mean = 5 + norm[3](v) * 8;
    const split = norm[5](v) > 0.55;
    const spread = 0.5 + norm[0](v) * 1.1;
    return Array.from({ length: 24 }, () => [labelOf(tree, v), lineageName(v), (mean + (split && rnd() < 0.45 ? 3.2 : 0) + gauss(rnd) * spread).toFixed(2)]);
  }));
  return { newick, tips: csv(tipHead, tipRows), composition, assay, expression };
}

export const TABLES = [
  ["tip_metadata", "tips"],
  ["compositional_data", "composition"],
  ["replicate_assay", "assay"],
  ["expression_profile", "expression"],
];

// Default view: 500-tip fan tree with coloured branches and four outer layers
// (heatmap, stacked bars, boxplot, violin), each from its own table.
export async function loadShowcase(app) {
  const d = showcaseData();
  app.demoState = null;
  app.layout = "fan";
  const timings = await app.load(d.newick, { name: "showcase.nwk", worker: true });
  app.layers = defaultLayers();
  app.activeLayer = null;
  app.refreshLayers();
  app.setLadderize(true);
  for (const [id, part] of TABLES) {
    const file = `${id}.csv`;
    app.addTable({ name: file, file, format: "csv", example: "showcase_" + id, table: tableFromText(d[part], file), title: id }, id);
    if (id === "tip_metadata") app.joinTable(id, { treeBy: "node", dataBy: "node", join: "left" });
  }
  app.updatePanel();
  const labels = app.layers.find((l) => l.type === "tip_labels");
  if (labels) app.setLayerVisible(labels.id, false);
  app.setColorBy("branch", { data: "tip_metadata", field: "lineage", palette: "okabeito", naColor: null });
  const by = (data, extra) => ({ data, treeBy: "label", dataBy: "sample_id", gap: 0.015, ...extra });
  app.addLayer("extra_heatmap", { data: "tip_metadata", treeBy: "node", dataBy: "node", columns: ["growth", "salinity", "oxygen", "temperature"], palette: "magma", gap: 0.03, width: 0.2 });
  app.addLayer("extra_absolute_bar", by("compositional_data", { value: "count", colorField: "component", palette: "friendly", width: 0.22 }));
  app.addLayer("extra_boxplot", by("replicate_assay", { value: "measure", fillField: "host", colorField: "host", palette: "candy", alpha: 0.7, linewidth: 0.2, outliers: false, width: 0.22 }));
  app.addLayer("extra_violin", by("expression_profile", { value: "expression", fillField: "lineage", colorField: "lineage", palette: "okabeito", alpha: 0.45, linewidth: 0.15, drawQuantiles: [0.5], width: 0.25 }));
  app.selectLayer(null);
  app.fit();
  return timings;
}
